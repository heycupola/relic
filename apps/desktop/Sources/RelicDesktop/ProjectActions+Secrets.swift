import Foundation
import RelicDesktopCore

/// A secret's value, its key and its changes.
extension ProjectActions {
    // MARK: Values

    /// Whether "Show" and "Copy" can run: this Mac can ask who is there, and the environment is
    /// open or the person has a grant for this secret.
    func canReadValue(of context: SecretContext) -> Bool {
        guard context.valueBarrier == nil else { return false }
        switch store.readAccess(to: context.ref) {
        case .open, .granted: return true
        case .checking, .unknown, .none, .requested: return false
        }
    }

    /// "Show", or "Hide" while this secret's value is shown.
    func toggleValue(of context: SecretContext) {
        let ref = context.ref
        if case .shown(.value(ref, _), _) = store.values.state {
            store.values.hide()
        } else if canReadValue(of: context) {
            Task { await store.values.show(ref) }
        }
    }

    /// Copies without showing. A failure is in the Value well of the secret, which is selected.
    func copyValue(of context: SecretContext, as format: SecretRevealer.CopyFormat = .value) {
        guard canReadValue(of: context) else { return }
        let ref = context.ref
        Task {
            guard await store.values.copy(ref, as: format) else { return }
            switch format {
            case .value: feedback.showToast("Copied value · clears in 30 seconds")
            case .envLine: feedback.showToast("Copied KEY=value · clears in 30 seconds")
            }
        }
    }

    func copyKey(of secret: ProjectSecret) {
        Pasteboard.copyText(secret.key.exact)
        feedback.showToast("Copied key")
    }

    /// One version's value per prompt. The popover shows while the state holds it.
    func showVersion(_ version: Int, of context: SecretContext) {
        guard canReadValue(of: context) else { return }
        let ref = context.ref
        Task {
            await store.values.showVersion(version, of: ref)
            if case .failed(.showVersion(version, ref), let error) = store.values.state {
                reportVersion(version, "wasn’t shown", error, context)
            }
        }
    }

    func copyVersion(_ version: Int, of context: SecretContext) {
        guard canReadValue(of: context) else { return }
        let ref = context.ref
        Task {
            if await store.values.copyVersion(version, of: ref) {
                feedback.showToast("Copied version \(version) · clears in 30 seconds")
            } else if case .failed(.copyVersion(version, ref), let error) = store.values.state {
                reportVersion(version, "wasn’t copied", error, context)
            }
        }
    }

    /// A version has no well of its own, so its failure is a notice. A cancelled prompt says nothing.
    private func reportVersion(_ version: Int, _ outcome: String, _ error: VaultError, _ context: SecretContext) {
        store.values.hide()
        guard error != .authenticationCancelled else { return }
        feedback.show(Notice(title: "Version \(version) \(outcome)", error: error, message: missingSentence(error, context)))
    }

    /// The app's sentence for a secret or a place that is gone, or for a refused prompt.
    func missingSentence(_ error: VaultError, _ context: SecretContext) -> String? {
        ErrorText.missing(
            error, key: context.secret.key.display, folder: context.secret.folder?.display,
            environment: context.environment.name.display, project: context.project.name.display
        )
    }

    // MARK: Questions

    func askToDelete(_ context: SecretContext) {
        let key = context.secret.key.display
        // Without an active plan the backend lets a secret go and refuses to bring it back. A CLI
        // that lists no details is older than `rollback --json`, which the undo runs.
        let canUndo = context.project.permissions.canChange && context.secret.details != nil
        let kept = canUndo ? "Its value stays in the history, and Edit > Undo brings it back." : "Its value stays in the history."
        router.ask(WindowAlert(
            title: "Delete “\(key)”?",
            message: "It is removed from \(context.place). \(kept)",
            confirmation: .init(title: "Delete", isDestructive: true, action: .deleteSecret(context.ref, registersUndo: canUndo))
        ))
    }

    func askToRestore(version: Int, of context: SecretContext) {
        router.ask(WindowAlert(
            title: "Restore version \(version) of “\(context.secret.key.display)”?",
            message: "It becomes the current value in \(context.environment.name.display). "
                + "The value it replaces stays in the history.",
            confirmation: .init(title: "Restore", action: .restoreVersion(version, of: context.ref))
        ))
    }

    // MARK: Changes

    func deleteSecret(_ ref: SecretRef, registersUndo: Bool) async {
        let key = ListedName(ref.secret.key).display
        let next = neighbour(of: ref)
        switch await run(.deletingSecret(ref), { try await self.store.deleteSecret(ref) }) {
        case .success?:
            if secrets.selection == ref.secret, isInFront(ref) { secrets.selection = next }
            feedback.showToast("Deleted \(key)")
            if registersUndo { registerUndo(ofDeleting: ref) }
        case .failure(let error)?:
            feedback.show(Notice(title: "\(key) wasn’t deleted", error: error))
        case nil:
            break
        }
    }

    func restore(version: Int, of ref: SecretRef) async {
        let key = ListedName(ref.secret.key).display
        switch await run(.restoringVersion(ref), { try await self.store.restoreSecret(ref, toVersion: version) }) {
        case .success(let result)?:
            // The list has a new current version on top. The one that was selected is an earlier one still.
            secrets.selectedVersion = nil
            feedback.showToast(result.changed ? "Restored version \(version)" : "Version \(version) is already the current value")
        case .failure(let error)?:
            feedback.show(Notice(title: "\(key) wasn’t restored", error: error))
        case nil:
            break
        }
    }

    /// Edit > Undo Delete Secret. There is no redo: a second delete would need its own question.
    func restoreDeleted(_ ref: SecretRef) async {
        let key = ListedName(ref.secret.key).display
        switch await run(.restoringDeleted(ref), { try await self.store.restoreDeletedSecret(ref) }) {
        case .success?:
            reveal(ref)
            feedback.showToast("Restored \(key)")
        case .failure(let error)?:
            feedback.show(Notice(title: "\(key) wasn’t restored", error: error))
        case nil:
            break
        }
    }

    private func registerUndo(ofDeleting ref: SecretRef) {
        guard let undoManager = undoManager() else { return }
        undoManager.registerUndo(withTarget: self) { actions in
            Task { @MainActor in await actions.restoreDeleted(ref) }
        }
        undoManager.setActionName("Delete Secret")
    }

    // MARK: Selection

    /// Puts a secret in front: its row is selected, in its environment unless the selected folder lists it.
    func reveal(_ ref: SecretRef) {
        if !isInFront(ref) {
            guard store.environment(ref.environmentID) != nil else { return }
            navigation.showSecrets(of: ref.environmentID)
        }
        secrets.query = ""
        secrets.selection = ref.secret
    }

    /// Whether the list in front is the one that holds this secret.
    private func isInFront(_ ref: SecretRef) -> Bool {
        guard case .secrets(_, let environment, let folder) = navigation.front,
              environment.id == ref.environmentID else { return false }
        return folder == nil || folder?.name.exact == ref.secret.folder
    }

    /// The row after a secret, or the one before it when it is the last. It takes the selection
    /// when the secret is deleted.
    private func neighbour(of ref: SecretRef) -> SecretID? {
        guard case .secrets(_, let environment, let folder) = navigation.front,
              environment.id == ref.environmentID else { return nil }
        let rows = secrets.groups(of: environment, folder: folder).flatMap(\.secrets).map(\.id)
        guard let index = rows.firstIndex(of: ref.secret) else { return nil }
        if index + 1 < rows.count { return rows[index + 1] }
        return index > 0 ? rows[index - 1] : nil
    }
}
