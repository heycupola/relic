import AppKit
import RelicDesktopCore
import SwiftUI

/// Changes a vault item's name and the fields that are typed again, and removes optional ones. A
/// stored value is never loaded into the form: what stays empty stays as it is. The draft lives in
/// this view's memory until it is saved, goes to the Relic CLI over stdin, and is wiped on save,
/// cancel and lock.
struct EditItemSheet: View {
    let environment: AppEnvironment
    let item: VaultItem

    /// The names of the item's fields when the sheet opened. Empty when its detail wasn't loaded:
    /// nothing can be removed then.
    let present: [String]

    @State private var name: String
    /// Nil for a kind of a newer CLI. The app doesn't know its fields.
    @State private var draft: VaultItemDraft?
    @State private var failure: VaultError?
    /// Why "Generate" made nothing.
    @State private var generatorFailure: String?
    @State private var isRunning = false
    @FocusState private var focus: VaultFormField?

    init(environment: AppEnvironment, item: VaultItem, present: [String]) {
        self.environment = environment
        self.item = item
        self.present = present
        _name = State(initialValue: item.name)
        _draft = State(initialValue: item.kind.map { VaultItemDraft(kind: $0) })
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
        .onAppear {
            // An editor takes the keyboard itself.
            if openingEditor == nil { focus = (item.kind?.primaryField).map { .line($0) } ?? .name }
        }
        .onDisappear(perform: wipe)
        // The first edit after a failure brings the note back.
        .onChange(of: name) { forgetFailure() }
        .onChange(of: draft?.extent) { forgetFailure() }
        .onChange(of: draft?.options) { generatorFailure = nil }
        .onChange(of: environment.store.lockCount) { wipe() }
    }

    // MARK: Rows

    /// The rows of the item's kind, empty: only what is typed is changed.
    @ViewBuilder
    private var rows: some View {
        TextField("Name", text: $name)
            .focused($focus, equals: .name)
            .autocorrectionDisabled()
        if let draft {
            VaultFieldRows(
                draft: draft, purpose: .edit(present: present), focus: $focus, openingEditor: openingEditor,
                chooseFile: chooseFile, onGenerate: generate
            )
        }
    }

    /// The name is already there, and what is typed here is most often a new value. So the kind's
    /// first field has the keyboard when the sheet opens, which for some kinds is an editor.
    private var openingEditor: String? {
        guard let kind = item.kind, kind.field(kind.primaryField)?.isMultiline == true else { return nil }
        return kind.primaryField
    }

    // MARK: Slot and button

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var hasChange: Bool {
        trimmedName != item.name || draft?.hasChange == true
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
        if draft == nil {
            return SheetSlot(
                style: .note,
                text: InlineCode.attributed("Only the name can be changed here. `relic vault update` in Terminal changes the fields.")
            )
        }
        return .note("Only what you type is changed. It goes to the Relic CLI over stdin.")
    }

    // MARK: Actions

    /// Esc is "Cancel" from every field, and ⌘G generates as in New Credential. Return adds a line in
    /// an editor, so ⌘↩ saves.
    private func handleKey(_ event: NSEvent) -> Bool {
        let flags = Key.modifiers(event)
        if flags.isEmpty, event.keyCode == Key.escape {
            cancel()
            return true
        }
        if flags == .command, Key.isReturn(event) {
            save()
            return true
        }
        if flags == .command, event.charactersIgnoringModifiers?.lowercased() == "g", item.kind?.generatedField != nil {
            generate()
            return true
        }
        return false
    }

    private func generate() {
        guard let draft, let field = draft.kind.generatedField, !isRunning else { return }
        do {
            try draft.generate()
            focus = .line(field)
            forgetFailure()
        } catch {
            generatorFailure = error.sentence
        }
    }

    private func chooseFile() {
        guard let draft else { return }
        let wipeCount = draft.wipeCount
        environment.actions.chooseItemFile { file in
            // The sheet may have closed while the file was read. That empties the draft, and what is
            // read then is dropped.
            guard draft.wipeCount == wipeCount, !isRunning else { return }
            switch file {
            case .success(let file):
                draft.fill(from: file)
                if trimmedName.isEmpty { name = file.name ?? "" }
                forgetFailure()
            case .failure(let error):
                generatorFailure = nil
                failure = error
            }
        }
    }

    private func forgetFailure() {
        failure = nil
        generatorFailure = nil
    }

    /// Only what was typed or marked as removed, and the name only when it differs.
    private var change: VaultItemChange {
        VaultItemChange(
            name: trimmedName == item.name ? nil : trimmedName, fields: draft?.values() ?? [:],
            removed: draft?.removed ?? []
        )
    }

    private func save() {
        guard canSave, !isRunning else { return }
        let store = environment.store, id = item.id
        let change = change
        let savedName = change.name ?? item.name
        isRunning = true
        forgetFailure()
        Task {
            switch await environment.actions.submit({ try await store.update(id, with: change) }) {
            case .done:
                if environment.settings.clearClipboardAfterSave { draft?.clearPastedClipboard() }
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

    /// An editor notes a paste itself.
    private func notePaste() {
        if case .line(let field)? = focus { draft?.notePaste(into: field) }
    }

    /// Empties what was typed. The name stays, so the title's row doesn't change while the sheet closes.
    private func wipe() {
        draft?.wipe()
    }
}
