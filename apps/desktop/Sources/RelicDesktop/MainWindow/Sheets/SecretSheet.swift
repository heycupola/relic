import AppKit
import RelicDesktopCore
import SwiftUI

/// New Secret and Edit Value: two forms of one sheet. The value that is typed stays in the
/// editor's own storage until it is saved, and is wiped on save, cancel and lock. The stored
/// value is never loaded into it. An edit that changes only the scope sends no value at all.
struct SecretSheet: View {
    static let editSize = CGSize(width: 480, height: 324)

    /// New Secret is one row higher where it has "Type".
    static func newSize(in listed: ProjectEnvironment) -> CGSize {
        CGSize(width: 480, height: offersType(in: listed) ? 432 : 396)
    }

    /// Whether a new secret can be a number or a boolean here. The CLIs that report an
    /// environment's protection are the ones that take `--type`, and an older one has no way to say it.
    private static func offersType(in listed: ProjectEnvironment) -> Bool {
        listed.isProtected != nil
    }

    let environment: AppEnvironment
    /// Where the new row is, after a save: the list takes the keyboard.
    let focusList: @MainActor () -> Void

    let project: Project
    let listed: ProjectEnvironment
    /// The secret whose value is replaced. Nil for a new secret.
    let edited: ProjectSecret?

    @State private var key = ""
    @State private var scope: SecretScope?
    /// What a new secret's value is read as. "Text" leaves the choice to the CLI, which is text.
    @State private var type = SecretValueType.string
    @State private var folderID: ProjectFolder.ID?
    @State private var draft = SecretDraft()
    @State private var showsDraft = false
    @State private var failure: VaultError?
    /// The secret that the CLI found in the way of a new one, after the list was loaded.
    @State private var conflict: SecretID?
    /// True after the CLI refused to change the scope without a value, which older ones do.
    @State private var scopeNeedsValue = false
    @State private var isRunning = false
    /// What the sheet said when it sent the value or began to close. By the time the answer is
    /// there the list is loaded again, and it would call the new key one that is already there.
    @State private var settled: Verdict?
    @FocusState private var isKeyFocused: Bool

    init(environment: AppEnvironment, project: Project, listed: ProjectEnvironment, folder: ProjectFolder.ID?,
         focusList: @escaping @MainActor () -> Void) {
        self.environment = environment
        self.focusList = focusList
        self.project = project
        self.listed = listed
        edited = nil
        _scope = State(initialValue: .shared)
        _folderID = State(initialValue: folder)
    }

    init(environment: AppEnvironment, editing context: SecretContext, focusList: @escaping @MainActor () -> Void) {
        self.environment = environment
        self.focusList = focusList
        project = context.project
        listed = context.environment
        edited = context.secret
        _scope = State(initialValue: context.secret.scope)
        _folderID = State(initialValue: nil)
    }

    var body: some View {
        let verdict = verdict
        SheetScaffold(
            title: title,
            place: place,
            slot: verdict.slot,
            leading: SheetAction.openDashboard(for: failure),
            action: SheetAction(
                title: verdict.actionTitle,
                isEnabled: verdict.canSave && (!draft.isEmpty || changesScopeAlone)
                    && !environment.projects.isChanging,
                isBusy: isRunning,
                busyShape: .lock,
                perform: save
            ),
            isRunning: isRunning,
            onCancel: cancel
        ) {
            if edited == nil {
                TextField("Key", text: $key, prompt: Text(verbatim: "API_KEY"))
                    .font(RelicTheme.monoDataFont)
                    .autocorrectionDisabled()
                    .focused($isKeyFocused)
            }
            valueRow
            scopeRow
            if edited == nil {
                if Self.offersType(in: listed) {
                    typeRow
                }
                folderRow
            }
        }
        .background(KeyEventMonitor(handler: handleKey))
        .onAppear { isKeyFocused = edited == nil }
        .onDisappear(perform: wipe)
        // The first edit after a failure brings back what the slot said before.
        .onChange(of: key) { failure = nil }
        .onChange(of: scope) { failure = nil }
        .onChange(of: type) { failure = nil }
        .onChange(of: folderID) { failure = nil }
        .onChange(of: draft.length) { failure = nil }
        .onChange(of: environment.store.lockCount) { wipe() }
    }

    // MARK: Title

    private var title: AttributedString {
        if let edited { return SheetTitle.naming("Edit", key: edited.key.display) }
        return SheetTitle.plain("New Secret")
    }

    /// "shop-api · production", and with the folder of the secret that is edited.
    private var place: String {
        let environmentName = listed.name.display
        let within = edited?.folder.map { "\(environmentName)/\($0.display)" } ?? environmentName
        return "\(project.name.display) · \(within)"
    }

    // MARK: Rows

    private var valueRow: some View {
        HStack(alignment: .top, spacing: 8) {
            // The editor says "Value" to VoiceOver itself.
            Text("Value")
                .padding(.top, SecretValueEditor.firstLineInset)
                .padding(.trailing, 8)
                .accessibilityHidden(true)
            SecretValueEditor(
                draft: draft,
                hidesText: !showsDraft,
                prompt: edited == nil ? nil : "New value",
                takesFocus: edited != nil
            )
            Button {
                showsDraft.toggle()
            } label: {
                Image(systemName: showsDraft ? "eye.slash" : "eye")
            }
            .buttonStyle(.borderless)
            .padding(.top, SecretValueEditor.firstLineInset)
            .help(showsDraft ? "Hide what you typed" : "Show what you typed")
            .accessibilityLabel(showsDraft ? "Hide what you typed" : "Show what you typed")
        }
    }

    private var scopeRow: some View {
        LabeledContent("Scope") {
            Picker("Scope", selection: $scope) {
                ForEach([SecretScope.shared, .server, .client], id: \.self) { option in
                    Text(option.title).tag(SecretScope?.some(option))
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .modifier(FillsWidth())
            .frame(width: 228)
        }
        .help("Commands can ask for one scope, for example --scope client,shared for a frontend build.")
    }

    /// Only for a new secret. An edit keeps the type while the new value fits it. A value that
    /// isn’t what was chosen is refused by the CLI, and the slot says so.
    private var typeRow: some View {
        Picker("Type", selection: $type) {
            Text("Text").tag(SecretValueType.string)
            Text("Number").tag(SecretValueType.number)
            Text("True or false").tag(SecretValueType.boolean)
        }
    }

    private var folderRow: some View {
        Picker("Folder", selection: $folderID) {
            Text("No folder").tag(ProjectFolder.ID?.none)
            ForEach(listed.folders) { folder in
                Text(verbatim: folder.name.display).tag(ProjectFolder.ID?.some(folder.id))
            }
        }
        .disabled(listed.folders.isEmpty)
    }

    // MARK: What the slot says

    private struct Verdict {
        let slot: SheetSlot
        var actionTitle = "Save"
        var canSave = true
        /// True for "Replace" and "Save Anyway": the person was told that a value may be replaced.
        var replaces = false
    }

    private var folder: ProjectFolder? {
        listed.folders.first { $0.id == folderID }
    }

    /// The secret that a save writes.
    private var target: SecretID {
        edited?.id ?? SecretID(folder: folder?.name.exact, key: key)
    }

    /// "production", or "production/payments" with a folder chosen.
    private var targetPlace: String {
        folder.map { "\(listed.name.display)/\($0.name.display)" } ?? listed.name.display
    }

    private var verdict: Verdict {
        settled ?? verdict(after: failure)
    }

    /// The first that applies.
    private func verdict(after failure: VaultError?) -> Verdict {
        if edited == nil, let reason = SecretKeyRule.reason(against: key) {
            return Verdict(slot: .error(reason), canSave: false)
        }
        if draft.length > SecretValue.maxLength {
            let limit = SecretValue.maxLength.formatted()
            return Verdict(
                slot: .error("A value can have up to \(limit) characters. This one has \(draft.length.formatted())."),
                canSave: false
            )
        }
        if let failure {
            return Verdict(slot: .error(ErrorText.saving(failure, environment: listed.name.display)))
        }
        return edited == nil ? newVerdict : editVerdict
    }

    private var newVerdict: Verdict {
        let note = SheetSlot.note(
            "The Relic CLI encrypts the value on this Mac before it is sent.\nThis app doesn’t save or log it."
        )
        let content = environment.projects.contents[listed.id]
        // The sheet can open from an environment's context menu before that list has loaded.
        // Without the list nobody can say whether the key is new.
        switch content?.state {
        case .ready?:
            break
        case .failed(let error)?:
            return Verdict(slot: .error("The secrets didn’t load. \(error.brief)"), canSave: false)
        case .idle?, .loading?, nil:
            return Verdict(slot: note, canSave: false)
        }
        let target = target
        if conflict == target || content?.secrets.contains(where: { $0.id == target }) == true {
            return Verdict(
                slot: .warning(
                    "\(key) is already in \(targetPlace). Saving replaces its value, and the old one goes to the history."
                ),
                actionTitle: "Replace",
                replaces: true
            )
        }
        if !key.isEmpty, (content?.omitted ?? 0) > 0 {
            return Verdict(
                slot: .warning(
                    "Some secrets here have keys this app can’t show, so \(key) may already be in \(targetPlace). "
                        + "Saving would replace its value."
                ),
                actionTitle: "Save Anyway",
                replaces: true
            )
        }
        return Verdict(slot: note, canSave: !key.isEmpty)
    }

    /// An edit that changes the scope and leaves the value as it is.
    private var changesScopeAlone: Bool {
        guard let edited, let scope else { return false }
        return draft.isEmpty && scope != edited.scope
    }

    private var editVerdict: Verdict {
        if changesScopeAlone {
            if scopeNeedsValue {
                return Verdict(
                    slot: .error(
                        "This Relic CLI can’t change the scope alone. Enter the value again, or update the CLI."
                    ),
                    canSave: false
                )
            }
            return Verdict(slot: .note("Saving changes the scope. The value stays as it is."))
        }
        return Verdict(slot: .note(
            "Saving replaces the value. The old one goes to the history.\n"
                + "The Relic CLI encrypts the new value on this Mac before it is sent."
        ))
    }

    // MARK: Actions

    /// Esc is the sheet's "Cancel" also while the editor has the keyboard, where it would offer
    /// to complete the word. Return adds a line there, so ⌘↩ saves.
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
        return false
    }

    private func save() {
        guard settled == nil else { return }
        let verdict = verdict
        let scopeAlone = changesScopeAlone
        guard verdict.canSave, !draft.isEmpty || scopeAlone, !isRunning,
              !environment.projects.isChanging else { return }
        let store = environment.projects
        let ref = SecretRef(environmentID: listed.id, secret: target)
        if scopeAlone, let scope {
            saveScope(scope, of: ref)
            return
        }
        let edited = edited
        // An edit sends the scope only when it changed. The CLI then leaves the old one.
        let sentScope = edited == nil || scope != edited?.scope ? scope : nil
        let replaces = edited != nil || verdict.replaces
        // "Text" sends no type. Where the row isn't there, nothing was chosen.
        let sentType = edited == nil && Self.offersType(in: listed) && type != .string ? type : nil
        let value = draft.value()
        isRunning = true
        // A reason from the last try is not what this one says.
        settled = self.verdict(after: nil)
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await store.setSecret(ref, to: value, scope: sentScope, type: sentType, replacing: replaces)
            }
            switch result {
            case .done(let written):
                if environment.settings.clearClipboardAfterSave { draft.clearPastedClipboard() }
                // The dots stay while the sheet closes.
                wipe()
                environment.router.closeSheet()
                show(written, of: ref, wasEdit: edited != nil, replaced: replaces)
            case .failed(.replacementNotConfirmed):
                // Someone added the key after the list was loaded. The slot asks, as it does
                // for a key that is in the list.
                isRunning = false
                settled = nil
                conflict = ref.secret
            case .failed(let error):
                isRunning = false
                settled = nil
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }

    /// Changes the scope and leaves the value as it is. Nothing is decrypted or sent for it.
    private func saveScope(_ scope: SecretScope, of ref: SecretRef) {
        let store = environment.projects
        isRunning = true
        settled = verdict(after: nil)
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await store.setScope(of: ref, to: scope)
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes. The "Scope" row shows the result.
                wipe()
                environment.router.closeSheet()
                Announcer.announce("Scope changed to \(scope.title)")
            case .failed(.unsupportedCLI):
                isRunning = false
                settled = nil
                scopeNeedsValue = true
            case .failed(let error):
                isRunning = false
                settled = nil
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }

    /// The result is on screen: the new row is selected, or the toast says that the value was replaced.
    private func show(_ written: SecretWriteResult, of ref: SecretRef, wasEdit: Bool, replaced: Bool) {
        let key = ListedName(ref.secret.key).display
        if wasEdit {
            if written == .created {
                environment.feedback.show(Notice(
                    style: .warning,
                    title: "\(key) had been deleted",
                    message: "It was deleted while this sheet was open. Saving created it again."
                ))
            } else {
                environment.feedback.showToast("Value replaced")
            }
            return
        }
        environment.actions.reveal(ref)
        focusList()
        if written == .updated, !replaced {
            environment.feedback.show(Notice(
                style: .warning,
                title: "\(key) was already there",
                message: "It was added while this sheet was open. Your value replaced it, and the other one is in the history."
            ))
        } else {
            Announcer.announce("Saved \(key)")
        }
    }

    private func cancel() {
        guard !isRunning else { return }
        wipe()
        environment.router.closeSheet()
    }

    /// Empties the editor. Everything else stays as it is, so the sheet doesn't change while it closes.
    private func wipe() {
        if settled == nil { settled = verdict }
        draft.wipe()
    }
}

/// The sheet's words for what a secret's key may be. The rule itself is Core's.
extension SecretKeyRule {
    /// Why a key can't be used. Nil for a key that can, and for no key yet.
    static func reason(against key: String) -> String? {
        guard !key.isEmpty else { return nil }
        switch violation(of: key) {
        case .characters?:
            return "A key has letters, digits and underscores, and doesn’t start with a digit."
        case .length?:
            return "A key can have up to \(maxLength) characters. This one has \(key.count)."
        case nil:
            return nil
        }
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
