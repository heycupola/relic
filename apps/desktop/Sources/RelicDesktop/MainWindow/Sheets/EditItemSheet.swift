import AppKit
import RelicDesktopCore
import SwiftUI

/// Changes a vault item's name and the fields that are typed again. A stored value is never
/// loaded into the form: what stays empty stays as it is. The draft lives in this view's memory
/// until it is saved, goes to the Relic CLI over stdin, and is wiped on save, cancel and lock.
struct EditItemSheet: View {
    let environment: AppEnvironment
    let item: VaultItem

    private enum Field: Hashable { case name, value, username, password, url }

    @State private var name: String
    @State private var value = ""
    @State private var username = ""
    @State private var password = ""
    @State private var url = ""
    @State private var reveal = false
    @State private var options: SecretGenerator.Options
    @State private var failure: VaultError?
    /// Why "Generate" made nothing.
    @State private var generatorFailure: String?
    @State private var isRunning = false
    /// The clipboard's change count at the last paste into the value or the password.
    @State private var pasteChangeCount: Int?
    @FocusState private var focus: Field?

    private let generator = SecretGenerator()

    init(environment: AppEnvironment, item: VaultItem) {
        self.environment = environment
        self.item = item
        _name = State(initialValue: item.name)
        _options = State(initialValue: SecretGenerator.Options.recommended(for: item.kind ?? .secret))
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Edit “\(item.name)”"),
            slot: slot,
            action: SheetAction(
                title: "Save", isEnabled: canSave, isBusy: isRunning, busyShape: .lock, busyLabel: "Saving",
                perform: save
            ),
            isRunning: isRunning,
            onCancel: cancel
        ) {
            rows
        }
        .background(KeyEventMonitor(handler: handleKey))
        .modifier(PasteWatch(onPaste: notePaste))
        .onAppear { focus = secretField ?? .name }
        .onDisappear(perform: wipe)
        // The first edit after a failure brings the note back.
        .onChange(of: [name, value, username, password, url]) {
            failure = nil
            generatorFailure = nil
        }
        .onChange(of: options) { generatorFailure = nil }
        .onChange(of: environment.store.lockCount) { wipe() }
    }

    // MARK: Rows

    /// The rows of the item's kind, empty: only what is typed is changed. The app can't write the
    /// fields of the other kinds, and their rows aren't there.
    @ViewBuilder
    private var rows: some View {
        TextField("Name", text: $name)
            .focused($focus, equals: .name)
            .autocorrectionDisabled()
        switch item.kind {
        case .login?:
            TextField("Username", text: $username, prompt: Text("Unchanged"))
                .focused($focus, equals: .username)
                .autocorrectionDisabled()
            secretRow("Password", text: $password, field: .password)
            TextField("Website", text: $url, prompt: Text("Unchanged"))
                .focused($focus, equals: .url)
                .autocorrectionDisabled()
        case .api?, .secret?:
            secretRow("Value", text: $value, field: .value)
        case nil:
            EmptyView()
        }
    }

    private func secretRow(_ title: String, text: Binding<String>, field: Field) -> some View {
        CredentialSecretField(
            title: title, prompt: "Unchanged", text: text, reveal: $reveal, options: $options, focus: $focus,
            field: field, onGenerate: generate
        )
    }

    /// The field that "Generate" fills, and that has the keyboard when the sheet opens: the name
    /// is already there, and what is typed here is most often a new value.
    private var secretField: Field? {
        switch item.kind {
        case .login?: .password
        case .api?, .secret?: .value
        case nil: nil
        }
    }

    // MARK: Slot and button

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func hasText(_ text: String) -> Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var hasChange: Bool {
        if trimmedName != item.name { return true }
        switch item.kind {
        case .login?: return hasText(username) || !password.isEmpty || hasText(url)
        case .api?, .secret?: return !value.isEmpty
        case nil: return false
        }
    }

    private var canSave: Bool {
        !trimmedName.isEmpty && hasChange && !environment.store.isSaving
    }

    private var slot: SheetSlot {
        if let generatorFailure { return .error(generatorFailure) }
        switch failure {
        case .itemChanged?:
            // The store has loaded the list again, so the next "Save" is for the item as it is now.
            return .error("\(item.name) was changed on another device. Save again to change it anyway.")
        case let failure?:
            return .error(failure.brief)
        case nil:
            break
        }
        if item.kind == nil {
            return SheetSlot(
                style: .note,
                text: InlineCode.attributed("Only the name can be changed here. `relic vault update` in Terminal changes the fields.")
            )
        }
        return .note("Only what you type is changed. It goes to the Relic CLI over stdin.")
    }

    // MARK: Actions

    /// Esc is "Cancel" from every field, and ⌘G generates as in New Credential.
    private func handleKey(_ event: NSEvent) -> Bool {
        let flags = Key.modifiers(event)
        if flags.isEmpty, event.keyCode == Key.escape {
            cancel()
            return true
        }
        if flags == .command, event.charactersIgnoringModifiers?.lowercased() == "g" {
            generate()
            return true
        }
        return false
    }

    private func generate() {
        guard let secretField, !isRunning else { return }
        do {
            let generated = try generator.generate(options)
            if secretField == .password { password = generated } else { value = generated }
            focus = secretField
            failure = nil
            generatorFailure = nil
            // What is saved is no longer what was pasted.
            pasteChangeCount = nil
            Announcer.announce("Generated a \(options.length) character value")
        } catch {
            generatorFailure = error.sentence
        }
    }

    /// Only what was typed, and the name only when it differs.
    private var change: VaultItemChange {
        var fields: [String: SecretValue] = [:]
        switch item.kind {
        case .login?:
            if hasText(username) { fields["username"] = SecretValue(username) }
            if !password.isEmpty { fields["password"] = SecretValue(password) }
            if hasText(url) { fields["url"] = SecretValue(url) }
        case .api?, .secret?:
            if !value.isEmpty { fields["value"] = SecretValue(value) }
        case nil:
            break
        }
        return VaultItemChange(name: trimmedName == item.name ? nil : trimmedName, fields: fields)
    }

    private func save() {
        guard canSave, !isRunning else { return }
        let store = environment.store, id = item.id
        let change = change
        let savedName = change.name ?? item.name
        isRunning = true
        failure = nil
        generatorFailure = nil
        Task {
            switch await environment.actions.submit({ try await store.update(id, with: change) }) {
            case .done:
                if environment.settings.clearClipboardAfterSave, let pasteChangeCount {
                    Pasteboard.clear(ifUnchangedSince: pasteChangeCount)
                }
                // Now, and not only when the sheet has gone: the draft is done with.
                wipe()
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast("Saved \(savedName)")
            case .failed(let error):
                // The typed text stays: after "changed on another device" the same press saves it.
                isRunning = false
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }

    private func cancel() {
        guard !isRunning else { return }
        wipe()
        environment.router.closeSheet()
    }

    /// For "Clear the clipboard after saving a pasted value". The count says after the save
    /// whether the clipboard still holds what was pasted, so nothing is read from it.
    private func notePaste() {
        guard focus == .value || focus == .password else { return }
        pasteChangeCount = Pasteboard.changeCount
    }

    /// Empties what was typed. The name stays, so the title's row doesn't change while the sheet closes.
    private func wipe() {
        value = ""
        password = ""
        username = ""
        url = ""
        reveal = false
        pasteChangeCount = nil
    }
}
