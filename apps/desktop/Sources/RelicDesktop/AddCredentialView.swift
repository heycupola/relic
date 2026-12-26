import AppKit
import RelicDesktopCore
import SwiftUI

/// Masked entry for a new credential. The draft lives only in this view's memory; it is wiped
/// on save, cancel, kind change and lock, and submitted to the CLI over stdin.
struct AddCredentialView: View {
    /// The size of the main window's sheet. It is the same for every kind, so the kind picker
    /// stays under the pointer that clicked it, and high enough for a login with an expiry on the
    /// system's rows. The palette gives the form its own, larger area.
    static let sheetSize = CGSize(width: 480, height: 392)

    private static let generatorLengths = [16, 20, 24, 32, 40, 48, 64, 96, 128]

    let store: VaultStore
    let settings: AppSettings
    let initialName: String
    let onCancel: () -> Void
    let onSaved: (String) -> Void

    private enum Field: Hashable { case name, value, username, password, url }

    @State private var kind: CredentialKind
    @State private var name = ""
    @State private var value = ""
    @State private var username = ""
    @State private var password = ""
    @State private var url = ""
    @State private var hasExpiry = false
    @State private var expiration = defaultExpiration()
    @State private var reveal = false
    @State private var options: SecretGenerator.Options
    @State private var errorMessage: String?
    /// The clipboard's change count at the last paste into the value or the password.
    @State private var pasteChangeCount: Int?
    @FocusState private var focus: Field?
    @Environment(\.colorScheme) private var colorScheme

    private let generator = SecretGenerator()

    init(
        store: VaultStore,
        settings: AppSettings,
        initialName: String,
        initialKind: CredentialKind = .api,
        onCancel: @escaping () -> Void,
        onSaved: @escaping (String) -> Void
    ) {
        self.store = store
        self.settings = settings
        self.initialName = initialName
        self.onCancel = onCancel
        self.onSaved = onSaved
        _kind = State(initialValue: initialKind)
        _options = State(initialValue: SecretGenerator.Options.recommended(for: initialKind))
    }

    private static func defaultExpiration() -> Date {
        let calendar = Calendar.current
        let time = calendar.dateInterval(of: .minute, for: Date())?.start ?? Date()
        return calendar.date(byAdding: .day, value: 30, to: time) ?? time.addingTimeInterval(30 * 86_400)
    }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Kind", selection: $kind) {
                ForEach(CredentialKind.allCases, id: \.self) { kind in
                    Text(kind.displayName).tag(kind)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .modifier(FillsWidth())
            .disabled(store.isSaving)
            .padding(.horizontal, 20)
            .padding(.top, 18)

            // The form takes the height that the other two parts leave. With the short kinds
            // that is empty space, and the buttons stay where they are.
            Form {
                Section {
                    rows
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .disabled(store.isSaving)

            VStack(spacing: 18) {
                noteOrError
                HStack(spacing: 10) {
                    Spacer()
                    Button(action: cancel) {
                        Text("Cancel")
                            .frame(minWidth: RelicTheme.largeButtonLabelWidth(76))
                    }
                    .keyboardShortcut(.cancelAction)
                    // Not disabled while it saves: the dots are white, for the violet button.
                    Button(action: save) {
                        BusyLabel(title: "Save", isBusy: store.isSaving, shape: .lock, size: 18, busyLabel: "Saving")
                            .frame(minWidth: RelicTheme.largeButtonLabelWidth(76))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(RelicTheme.electric)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canSave && !store.isSaving)
                }
                .controlSize(.large)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
        }
        .frame(maxWidth: Self.sheetSize.width)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(KeyEventMonitor(handler: handleKey))
        .modifier(PasteWatch(onPaste: notePaste))
        .onAppear {
            name = initialName
            focus = initialName.isEmpty ? .name : (kind == .login ? .username : .value)
        }
        .onDisappear(perform: wipe)
        .onChange(of: kind) { _, newKind in
            wipeSecrets()
            hasExpiry = false
            expiration = Self.defaultExpiration()
            errorMessage = nil
            options = .recommended(for: newKind)
        }
        // The first edit after an error brings the note back.
        .onChange(of: [name, value, username, password, url]) { errorMessage = nil }
        .onChange(of: hasExpiry) { errorMessage = nil }
        .onChange(of: expiration) { errorMessage = nil }
        .onChange(of: options) { errorMessage = nil }
        .onChange(of: store.lockCount) { wipe() }
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        TextField("Name", text: $name, prompt: Text(namePrompt))
            .focused($focus, equals: .name)
            .autocorrectionDisabled()
        if kind == .login {
            TextField("Username", text: $username, prompt: Text(verbatim: "you@example.com"))
                .focused($focus, equals: .username)
                .autocorrectionDisabled()
            secretField("Password", text: $password, field: .password)
            TextField("Website", text: $url, prompt: Text(verbatim: "https://example.com (optional)"))
                .focused($focus, equals: .url)
                .autocorrectionDisabled()
        } else {
            secretField("Value", text: $value, field: .value)
        }
        HStack {
            Toggle("Set expiration", isOn: $hasExpiry)
                .toggleStyle(.checkbox)
            Spacer()
            // Always in the row, so the row is as high without a date as with one.
            DatePicker("Expires", selection: $expiration, in: Date()...,
                       displayedComponents: [.date, .hourAndMinute])
                .labelsHidden()
                .help("Local time · \(TimeZone.current.identifier)")
                .opacity(hasExpiry ? 1 : 0)
                .disabled(!hasExpiry)
                .accessibilityHidden(!hasExpiry)
        }
    }

    private var namePrompt: String {
        switch kind {
        case .api: "Stripe test key"
        case .login: "GitHub"
        case .secret: "Webhook signing secret"
        }
    }

    private var canSave: Bool {
        guard !store.isSaving, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        return kind == .login
            ? !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !password.isEmpty
            : !value.isEmpty
    }

    @ViewBuilder
    private func secretField(_ title: String, text: Binding<String>, field: Field) -> some View {
        HStack(spacing: 6) {
            Group {
                if reveal {
                    TextField(title, text: text)
                        .font(.body.monospaced())
                        .autocorrectionDisabled()
                } else {
                    SecureField(title, text: text)
                }
            }
            .focused($focus, equals: field)
            Button {
                reveal.toggle()
                focus = field
            } label: {
                Image(systemName: reveal ? "eye.slash" : "eye")
            }
            .buttonStyle(.borderless)
            .help(reveal ? "Hide \(title.lowercased())" : "Show \(title.lowercased())")
            .accessibilityLabel(reveal ? "Hide \(title.lowercased())" : "Show \(title.lowercased())")
            // The button generates. Its menu holds what the generator uses.
            Menu {
                Menu("Length") {
                    Picker("Length", selection: $options.length) {
                        ForEach(Self.generatorLengths, id: \.self) { length in
                            Text(verbatim: "\(length) characters").tag(length)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Divider()
                Toggle("Lowercase (a–z)", isOn: $options.lowercase)
                Toggle("Uppercase (A–Z)", isOn: $options.uppercase)
                Toggle("Digits (0–9)", isOn: $options.digits)
                Toggle("Symbols", isOn: $options.symbols)
                Toggle("Avoid look-alike characters", isOn: $options.avoidAmbiguous)
            } label: {
                Text("Generate")
            } primaryAction: {
                generate()
            }
            .controlSize(.small)
            .fixedSize()
            .help("Generate with the system random generator (⌘G)")
            .accessibilityLabel("Generate \(title.lowercased())")
        }
    }

    // MARK: Note and error

    /// Two lines, whichever it holds, so the buttons under it never move.
    @ViewBuilder
    private var noteOrError: some View {
        if let errorMessage {
            // A message of the CLI can name a command between backticks.
            let text = InlineCode.attributed(errorMessage)
            let spoken = String(text.characters)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.system(size: 13))
                Text(text)
                    .font(RelicTheme.metaFont)
                    .lineLimit(2, reservesSpace: true)
            }
            .foregroundStyle(RelicTheme.error(for: colorScheme))
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(spoken)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "Error: \(spoken)"))
        } else {
            Text("Sent to the Relic CLI over stdin.\nNothing is saved by this app, logged or copied.")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(2, reservesSpace: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: Actions

    private func handleKey(_ event: NSEvent) -> Bool {
        let flags = Key.modifiers(event)
        if flags.isEmpty, event.keyCode == Key.escape {
            cancel()
            return true
        }
        if flags == .command, Key.isReturn(event) {
            if canSave { save() }
            return true
        }
        // Return saves from every field, like the default button. Without a complete draft the
        // key goes on to the field.
        if flags.isEmpty, Key.isReturn(event), canSave {
            save()
            return true
        }
        if flags == .command, event.charactersIgnoringModifiers?.lowercased() == "g" {
            generate()
            return true
        }
        return false
    }

    private func generate() {
        guard !store.isSaving else { return }
        do {
            let generated = try generator.generate(options)
            if kind == .login {
                password = generated
                focus = .password
            } else {
                value = generated
                focus = .value
            }
            errorMessage = nil
            // What is saved is no longer what was pasted.
            pasteChangeCount = nil
            Announcer.announce("Generated a \(options.length) character value")
        } catch {
            errorMessage = switch error {
            case .noCharacterClasses: "Turn on at least one character set."
            case .invalidLength: "Choose a longer length for the selected character sets."
            case .randomSourceFailed: "The system random generator is unavailable."
            }
        }
    }

    private func save() {
        guard canSave else { return }
        let date = hasExpiry ? expiration : nil
        let credential: NewCredential = switch kind {
        case .api: .api(name: name, value: value, expiresAt: date)
        case .secret: .secret(name: name, value: value, expiresAt: date)
        case .login: .login(name: name, username: username, password: password, url: url, expiresAt: date)
        }
        let validated: NewCredential
        do {
            validated = try credential.validated()
        } catch {
            errorMessage = error.message
            Announcer.announce("Error: \(error.message)")
            return
        }
        errorMessage = nil
        let lockCount = store.lockCount
        Task {
            do {
                try await store.add(validated)
                guard store.isUnlocked, store.lockCount == lockCount else { return }
                if settings.clearClipboardAfterSave, let pasteChangeCount {
                    Pasteboard.clear(ifUnchangedSince: pasteChangeCount)
                }
                let savedName = validated.name
                wipe()
                onSaved(savedName)
            } catch {
                guard store.isUnlocked, store.lockCount == lockCount else { return }
                let message = (error as? VaultError)?.message ?? "The credential couldn’t be saved."
                errorMessage = message
                Announcer.announce("Error: \(message)")
            }
        }
    }

    private func cancel() {
        wipe()
        onCancel()
    }

    /// For "Clear the clipboard after saving a pasted value". The count says after the save
    /// whether the clipboard still holds what was pasted, so nothing is read from it.
    private func notePaste() {
        guard focus == .value || focus == .password else { return }
        pasteChangeCount = Pasteboard.changeCount
    }

    private func wipeSecrets() {
        value = ""
        password = ""
        reveal = false
        pasteChangeCount = nil
    }

    private func wipe() {
        wipeSecrets()
        name = ""
        username = ""
        url = ""
        hasExpiry = false
        expiration = Self.defaultExpiration()
        errorMessage = nil
    }
}

/// Built with the macOS 26 SDK, a segmented control is as wide as its segments unless it is told
/// to fill the width. The modifier that tells it came with that SDK, and so with Swift 6.2.
struct FillsWidth: ViewModifier {
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            content.buttonSizing(.flexible)
        } else {
            content
        }
        #else
        content
        #endif
    }
}
