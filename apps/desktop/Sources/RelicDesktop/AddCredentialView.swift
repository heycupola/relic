import AppKit
import RelicDesktopCore
import SwiftUI

/// Masked entry for a new credential. The draft lives only in this view's memory; it is wiped
/// on save, cancel, kind change and lock, and submitted to the CLI over stdin.
struct AddCredentialView: View {
    /// The size of the main window's sheet. It is the same for every kind, and the form scrolls
    /// when a kind has more rows than fit. The palette gives the form an area of its own.
    static let sheetSize = CGSize(width: 480, height: 460)

    let store: VaultStore
    let settings: AppSettings
    let initialName: String
    /// Nil in the palette. It closes when another window takes the keyboard, and the draft with it.
    let chooseFile: FileChooser?
    /// Also called with the first kind, when the form opens.
    let onKindChange: (CredentialKind) -> Void
    let onCancel: () -> Void
    let onSaved: (String) -> Void

    /// Asks for a file and hands over its text, or why there is none.
    typealias FileChooser = @MainActor (@escaping @MainActor (Result<VaultFileText, VaultError>) -> Void) -> Void

    @State private var name = ""
    /// The kind and its fields. Another kind has another draft.
    @State private var draft: VaultItemDraft
    @State private var hasExpiry = false
    @State private var expiration = defaultExpiration()
    @State private var errorMessage: String?
    @FocusState private var focus: VaultFormField?
    @Environment(\.colorScheme) private var colorScheme

    init(
        store: VaultStore,
        settings: AppSettings,
        initialName: String,
        initialKind: CredentialKind = .api,
        chooseFile: FileChooser? = nil,
        onKindChange: @escaping (CredentialKind) -> Void = { _ in },
        onCancel: @escaping () -> Void,
        onSaved: @escaping (String) -> Void
    ) {
        self.store = store
        self.settings = settings
        self.initialName = initialName
        self.chooseFile = chooseFile
        self.onKindChange = onKindChange
        self.onCancel = onCancel
        self.onSaved = onSaved
        _draft = State(initialValue: VaultItemDraft(kind: initialKind))
    }

    private static func defaultExpiration() -> Date {
        let calendar = Calendar.current
        let time = calendar.dateInterval(of: .minute, for: Date())?.start ?? Date()
        return calendar.date(byAdding: .day, value: 30, to: time) ?? time.addingTimeInterval(30 * 86_400)
    }

    var body: some View {
        VStack(spacing: 0) {
            // The form takes the height that the note and the buttons leave. With the short kinds
            // that is empty space, and the buttons stay where they are.
            Form {
                Section {
                    kindRow
                }
                // Without a footer for the other kinds: an empty one could still take its space.
                if let sentence = draft.kind.needsOneOfSentence {
                    Section {
                        rows
                    } footer: {
                        Text(verbatim: sentence)
                    }
                } else {
                    Section {
                        rows
                    }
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
            onKindChange(draft.kind)
            name = initialName
            focus = initialName.isEmpty ? .name : draft.kind.fields.first.map { .line($0.name) }
        }
        .onDisappear(perform: wipe)
        // The first edit after an error brings the note back.
        .onChange(of: name) { errorMessage = nil }
        .onChange(of: draft.extent) { errorMessage = nil }
        .onChange(of: hasExpiry) { errorMessage = nil }
        .onChange(of: expiration) { errorMessage = nil }
        .onChange(of: draft.options) { errorMessage = nil }
        .onChange(of: store.lockCount) { wipe() }
    }

    // MARK: Rows

    /// In the sidebar's order, with the kinds that always have a section there first.
    private var kindRow: some View {
        Picker("Kind", selection: Binding(get: { draft.kind }, set: { change(to: $0) })) {
            kindChoices(VaultSection.standardKinds)
            Divider()
            kindChoices(VaultSection.optionalKinds)
        }
        .pickerStyle(.menu)
    }

    private func kindChoices(_ rawValues: [String]) -> some View {
        ForEach(rawValues.compactMap(CredentialKind.init(rawValue:)), id: \.self) { kind in
            Label(kind.displayName, systemImage: kind.symbolName).tag(kind)
        }
    }

    @ViewBuilder
    private var rows: some View {
        TextField("Name", text: $name, prompt: Text(verbatim: namePrompt))
            .focused($focus, equals: .name)
            .autocorrectionDisabled()
        VaultFieldRows(
            draft: draft, purpose: .create, focus: $focus, chooseFile: chooseFile == nil ? nil : fillFromFile,
            onGenerate: generate
        )
        if draft.kind.hasExpiry {
            expirationRow
        }
    }

    private var expirationRow: some View {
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
        switch draft.kind {
        case .api: "Stripe test key"
        case .login: "GitHub"
        case .database: "Staging database"
        case .ssh: "Deploy key"
        case .certificate: "api.example.com"
        case .file: "service-account.json"
        case .note: "Recovery codes"
        case .secret: "Webhook signing secret"
        }
    }

    private var hasName: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var canSave: Bool { !store.isSaving && hasName && draft.isComplete }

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
        // Return saves from every field of one line, like the default button. Without a complete draft
        // the key goes on to the field. In an editor it adds a line.
        if flags.isEmpty, Key.isReturn(event), canSave, !draft.isInEditor {
            save()
            return true
        }
        if flags == .command, event.charactersIgnoringModifiers?.lowercased() == "g", draft.kind.generatedField != nil {
            generate()
            return true
        }
        return false
    }

    /// What was typed belongs to the kind that is left. Nothing of it moves to the other one.
    private func change(to kind: CredentialKind) {
        guard kind != draft.kind else { return }
        draft.wipe()
        draft = VaultItemDraft(kind: kind)
        hasExpiry = false
        expiration = Self.defaultExpiration()
        errorMessage = nil
        onKindChange(kind)
    }

    private func generate() {
        guard !store.isSaving, let field = draft.kind.generatedField else { return }
        do {
            try draft.generate()
            focus = .line(field)
            errorMessage = nil
        } catch {
            errorMessage = error.sentence
        }
    }

    private func fillFromFile() {
        let draft = draft, wipeCount = draft.wipeCount
        chooseFile? { file in
            // The form may have closed, or the person may have chosen another kind, while the file was
            // read. Both empty the draft, and what is read then is dropped.
            guard draft.wipeCount == wipeCount, draft === self.draft, !store.isSaving else { return }
            switch file {
            case .success(let file):
                draft.fill(from: file)
                if !hasName { name = file.name ?? "" }
                errorMessage = nil
            case .failure(let error):
                errorMessage = error.message
                Announcer.announce("Error: \(error.message)")
            }
        }
    }

    private func save() {
        guard canSave else { return }
        let credential = NewCredential(
            kind: draft.kind, name: name, fields: draft.values().mapValues { $0.reveal() },
            expiresAt: draft.kind.hasExpiry && hasExpiry ? expiration : nil
        )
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
                if settings.clearClipboardAfterSave { draft.clearPastedClipboard() }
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

    /// An editor notes a paste itself.
    private func notePaste() {
        if case .line(let field)? = focus { draft.notePaste(into: field) }
    }

    private func wipe() {
        draft.wipe()
        name = ""
        hasExpiry = false
        expiration = Self.defaultExpiration()
        errorMessage = nil
    }
}
