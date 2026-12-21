import AppKit
import RelicDesktopCore
import SwiftUI

/// Masked entry for a new credential. The draft lives only in this view's memory; it is wiped
/// on save, cancel, kind change and lock, and submitted to the CLI over stdin.
struct AddCredentialView: View {
    let store: VaultStore
    let settings: AppSettings
    let initialName: String
    let onCancel: () -> Void
    let onSaved: (String) -> Void

    private enum Field: Hashable { case name, value, username, password, url }

    @State private var kind: CredentialKind = .api
    @State private var name = ""
    @State private var value = ""
    @State private var username = ""
    @State private var password = ""
    @State private var url = ""
    @State private var hasExpiry = false
    @State private var expiration = defaultExpiration()
    @State private var reveal = false
    @State private var options = SecretGenerator.Options.recommended(for: .api)
    @State private var showOptions = false
    @State private var generatedNote: String?
    @State private var errorMessage: String?
    @FocusState private var focus: Field?

    private let generator = SecretGenerator()

    private static func defaultExpiration() -> Date {
        let calendar = Calendar.current
        let time = calendar.dateInterval(of: .minute, for: Date())?.start ?? Date()
        return calendar.date(byAdding: .day, value: 30, to: time) ?? time.addingTimeInterval(30 * 86_400)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("New Credential")
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                Spacer()
                Picker("Kind", selection: $kind) {
                    ForEach(CredentialKind.allCases, id: \.self) { kind in
                        Label(kind.displayName, systemImage: kind.symbolName).tag(kind)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 280)
                .disabled(store.isSaving)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            Divider()

            Form {
                Section {
                    TextField("Name", text: $name, prompt: Text(namePrompt))
                        .focused($focus, equals: .name)
                        .autocorrectionDisabled()
                    if kind == .login {
                        TextField("Username", text: $username, prompt: Text("you@example.com"))
                            .focused($focus, equals: .username)
                            .autocorrectionDisabled()
                        secretField("Password", text: $password, field: .password)
                        TextField("Website", text: $url, prompt: Text("https://example.com (optional)"))
                            .focused($focus, equals: .url)
                            .autocorrectionDisabled()
                    } else {
                        secretField("Value", text: $value, field: .value)
                    }
                    HStack {
                        Toggle("Set expiration", isOn: $hasExpiry)
                            .toggleStyle(.checkbox)
                        Spacer()
                        if hasExpiry {
                            DatePicker("Expires", selection: $expiration, in: Date()...,
                                       displayedComponents: [.date, .hourAndMinute])
                                .labelsHidden()
                                .help("Local time · \(TimeZone.current.identifier)")
                        }
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if let errorMessage {
                            StatusBanner(kind: .error, symbol: "exclamationmark.circle.fill", message: errorMessage)
                                .accessibilityLabel("Error: \(errorMessage)")
                        } else if let generatedNote {
                            Label(generatedNote, systemImage: "checkmark.shield")
                                .font(RelicTheme.metaFont)
                                .foregroundStyle(.secondary)
                        }
                        Text("Sent to the Relic CLI over stdin. Nothing is saved by this app, logged or copied.")
                            .font(RelicTheme.metaFont)
                            .foregroundStyle(.secondary)
                    }
                }

                Section {
                    DisclosureGroup("Generator options", isExpanded: $showOptions) {
                        Stepper(value: $options.length, in: SecretGenerator.Options.lengthRange, step: 4) {
                            LabeledContent("Length", value: "\(options.length) characters")
                        }
                        Toggle("Lowercase (a–z)", isOn: $options.lowercase)
                        Toggle("Uppercase (A–Z)", isOn: $options.uppercase)
                        Toggle("Digits (0–9)", isOn: $options.digits)
                        Toggle("Symbols", isOn: $options.symbols)
                        Toggle("Avoid look-alike characters", isOn: $options.avoidAmbiguous)
                    }
                }
            }
            .formStyle(.grouped)
            .disabled(store.isSaving)

            Divider()

            HStack(spacing: 8) {
                Button("Cancel", action: cancel)
                Spacer()
                if store.isSaving {
                    ProgressView().controlSize(.small).accessibilityLabel("Saving")
                }
                Button(action: save) {
                    HStack(spacing: 6) {
                        Text(store.isSaving ? "Saving…" : "Save")
                        Text("⌘↩")
                            .font(.system(size: 11, weight: .medium, design: .rounded))
                            .opacity(0.85)
                    }
                    .fixedSize()
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .fixedSize(horizontal: true, vertical: false)
                .disabled(!canSave)
                .accessibilityHint("Shortcut Command Return")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .background(KeyEventMonitor(handler: handleKey))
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
        .onChange(of: store.lockCount) { wipe() }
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
            Button {
                generate()
            } label: {
                HStack(spacing: 4) {
                    Text("Generate")
                    Text("⌘G")
                        .font(.system(size: 11, weight: .medium, design: .rounded))
                        .foregroundStyle(.secondary)
                }
            }
            .controlSize(.small)
            .help("Generate with the system random generator (⌘G)")
            .accessibilityLabel("Generate \(title.lowercased())")
        }
    }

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
        if flags == .command, event.charactersIgnoringModifiers?.lowercased() == "g" {
            generate()
            return true
        }
        return false
    }

    private func generate() {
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
            generatedNote = "Generated \(options.length) characters with the system random generator."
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
                if settings.clearClipboardAfterSave {
                    Pasteboard.clearIfContains(validated.secretValues)
                }
                let savedName = validated.name
                wipe()
                onSaved(savedName)
            } catch {
                guard store.isUnlocked, store.lockCount == lockCount else { return }
                let message = (error as? VaultError)?.message ?? "The credential couldn't be saved."
                errorMessage = message
                Announcer.announce("Error: \(message)")
            }
        }
    }

    private func cancel() {
        wipe()
        onCancel()
    }

    private func wipeSecrets() {
        value = ""
        password = ""
        reveal = false
        generatedNote = nil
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
