import Foundation
import Observation
import RelicDesktopCore

/// Starts every change of a project that has no sheet of its own, and the sign-out, and says how
/// it went: the toast for a result that nothing else on screen shows, the notice for a failure.
/// The menus, the context menus and the buttons all come through here, so each command has one
/// behaviour.
@MainActor
@Observable
final class ProjectActions {
    /// The change that runs, for the dots in its own place.
    enum Busy: Equatable {
        case deletingSecret(SecretRef)
        case restoringVersion(SecretRef)
        /// Undo of a delete. Nothing on screen belongs to it, so the account bar shows its dots.
        case restoringDeleted(SecretRef)
        case deletingEnvironment(ProjectEnvironment.ID)
        case deletingFolder(ProjectFolder.ID)
        case archiving(Project.ID)
        case unarchiving(Project.ID)
        case settingAccess(Project.ID)
        case settingRole(Collaborator.ID)
        case givingAccess(WaitingMember.ID, in: Project.ID)
        /// The dots of these two follow the store's `removing` and `rotating`, which outlast a lock.
        case removingCollaborator(Collaborator.ID)
        case rotatingKey(Project.ID)
        case revokingServiceAccount(ServiceAccount.ID)
        case allowingEmail
        case disallowingEmail(AllowedEmail.ID)
        /// Refreshing a share, revoking one and leaving one.
        case changingShare(EnvironmentShare.ID)
        /// Creating a preview and deleting one.
        case changingPreviews(of: Project.ID)
        /// Protecting an environment, and removing its protection.
        case settingProtection(ProjectEnvironment.ID)
        case denyingAccess(AccessRequest.ID)
        /// Withdrawing a request, revoking a grant and ending one's own.
        case revokingAccess(AccessRequest.ID)
        case deletingItem(VaultItem.ID)
        case unlinking(VaultLink, of: VaultItem.ID)
        /// Nothing on screen belongs to it either.
        case exporting(ProjectEnvironment.ID)

        /// The vault runs its own changes, one at a time, beside those of the projects.
        var isOfVault: Bool {
            switch self {
            case .deletingItem, .unlinking: true
            default: false
            }
        }
    }

    /// How a change that a sheet sent has ended.
    enum Submission<Output> {
        case done(Output)
        /// The sheet stays and shows the reason in its slot.
        case failed(VaultError)
        /// The app locked or the answer never came. The sheet is closed, and nothing is left for it to say.
        case dropped
    }

    @ObservationIgnored let store: ProjectStore
    @ObservationIgnored let navigation: NavigationModel
    @ObservationIgnored let secrets: SecretsModel
    @ObservationIgnored let router: WindowRouter
    @ObservationIgnored let feedback: WindowFeedback
    @ObservationIgnored let vault: VaultStore
    @ObservationIgnored let recovery: RecoveryStore
    @ObservationIgnored let browser: VaultBrowserModel
    @ObservationIgnored let panels = FilePanels()
    /// The main window's undo manager, for "Undo Delete Secret".
    @ObservationIgnored var undoManager: @MainActor () -> UndoManager? = { nil }

    private(set) var busy: Busy?
    /// The vault's change that runs. One of a project can run at once, and each keeps its dots.
    private(set) var vaultBusy: Busy?
    /// True once this CLI has refused to hand a vault field to the app. An item's page then offers
    /// the command for Terminal, and asks nobody for Touch ID for an answer that is known.
    var fieldsNeedTerminal = false

    init(store: ProjectStore, vault: VaultStore, recovery: RecoveryStore, browser: VaultBrowserModel,
         navigation: NavigationModel, secrets: SecretsModel, router: WindowRouter, feedback: WindowFeedback) {
        self.store = store
        self.vault = vault
        self.recovery = recovery
        self.browser = browser
        self.navigation = navigation
        self.secrets = secrets
        self.router = router
        self.feedback = feedback
    }

    /// What the confirming button of an alert starts.
    func perform(_ action: WindowAlert.Action) {
        Task {
            switch action {
            case .deleteSecret(let ref, let registersUndo):
                await deleteSecret(ref, registersUndo: registersUndo)
            case .restoreVersion(let version, let ref):
                await restore(version: version, of: ref)
            case .deleteEnvironment(let id, let name):
                await deleteEnvironment(id, name: name)
            case .deleteFolder(let id, let environmentID, let name):
                await deleteFolder(id, in: environmentID, name: name)
            case .archive(let id, let name):
                await archive(id, name: name)
            case .unarchive(let id, let name, let price):
                await unarchive(id, name: name, confirmedPrice: price)
            case .setAccess(let access, let id):
                await setAccess(access, of: id)
            case .signOut:
                await signOut()
            case .removeRecoveryCode:
                await removeRecoveryCode()
            case .removeCollaborator(let id, let projectID, let email):
                await removeCollaborator(id, from: projectID, email: email)
            case .rotateKey(let id, let name):
                await rotateKey(of: id, name: name)
            case .revokeServiceAccount(let id, let projectID, let name):
                await revokeServiceAccount(id, in: projectID, name: name)
            case .protect(let id, let name):
                await setProtection(true, of: id, name: name)
            case .unprotect(let id, let name):
                await setProtection(false, of: id, name: name)
            case .revokeAccess(let id, let projectID, let who):
                await revokeAccess(id, in: projectID, who: who)
            case .deleteItem(let id, let name):
                await deleteItem(id, name: name)
            }
        }
    }

    /// Runs the change of a sheet. A notice that is still up is about the change before.
    /// `unknown` is what the window says when the answer never came.
    func submit<Output: Sendable>(ifUnknown unknown: Notice = .outcomeUnknown,
                                  _ change: @MainActor () async throws -> Output) async -> Submission<Output> {
        feedback.closeNotice()
        let lockCount = vault.lockCount
        do {
            let output = try await change()
            return vault.lockCount == lockCount ? .done(output) : .dropped
        } catch {
            // A lock has closed the sheet and wiped its draft already.
            guard vault.lockCount == lockCount else { return .dropped }
            let error = Self.vaultError(error)
            switch error {
            case .locked:
                return .dropped
            case .outcomeUnknown:
                // Nobody can say whether the change was made. The list is loaded again by now.
                router.closeSheet()
                feedback.show(unknown)
                return .dropped
            default:
                return .failed(error)
            }
        }
    }

    /// Runs a command of a sheet that changes nothing, such as the review before a change. Nil
    /// after a lock, which has closed the sheet.
    func look<Output: Sendable>(_ load: @MainActor () async throws -> Output) async -> Result<Output, VaultError>? {
        feedback.closeNotice()
        let lockCount = vault.lockCount
        do {
            let output = try await load()
            return vault.lockCount == lockCount ? .success(output) : nil
        } catch {
            guard vault.lockCount == lockCount else { return nil }
            let error = Self.vaultError(error)
            return error == .locked ? nil : .failure(error)
        }
    }

    /// Runs a change that was confirmed in an alert or needs no question. Nil after a lock.
    func run<Output: Sendable>(_ busy: Busy,
                               _ change: @MainActor () async throws -> Output) async -> Result<Output, VaultError>? {
        feedback.closeNotice()
        let lockCount = vault.lockCount
        let slot: ReferenceWritableKeyPath<ProjectActions, Busy?> = busy.isOfVault ? \.vaultBusy : \.busy
        self[keyPath: slot] = busy
        defer { if self[keyPath: slot] == busy { self[keyPath: slot] = nil } }
        do {
            let output = try await change()
            return vault.lockCount == lockCount ? .success(output) : nil
        } catch {
            guard vault.lockCount == lockCount else { return nil }
            let error = Self.vaultError(error)
            return error == .locked ? nil : .failure(error)
        }
    }

    // MARK: The CLI's session

    /// "Sign Out…" of both menus. The alert is on the window's root, so it also asks in front of a
    /// full-window state.
    func askToSignOut() {
        router.ask(WindowAlert(
            title: "Sign out of Relic on this Mac?",
            message: "The Relic CLI forgets your session and your stored master password, in Terminal too. Nothing is deleted from your account.",
            confirmation: .init(title: "Sign Out", isDestructive: true, action: .signOut)
        ))
    }

    /// "Signed out" is the result, so nothing is said when it worked. A failure is a notice over the
    /// lists, and in front of a full-window state the line under the stack's controls.
    private func signOut() async {
        feedback.closeNotice()
        feedback.closeStackFailure()
        do {
            try await vault.signOut()
        } catch {
            let error = Self.vaultError(error)
            // After a lock there is nobody to tell. An error about the session has changed the stack,
            // and the stack says it.
            guard vault.isUnlocked, error != .locked, !error.isAboutSession else { return }
            let reason = ErrorText.repeatable(error)
            if vault.phase.showsLists {
                feedback.show(Notice(title: "You weren’t signed out", message: reason))
            } else {
                feedback.showStackFailure("You weren’t signed out. \(reason)")
            }
        }
    }

    /// For a lock: the change that ran belongs to the session that ended.
    func reset() {
        panels.close()
        busy = nil
        vaultBusy = nil
        // Another CLI may be trusted by the next unlock.
        fieldsNeedTerminal = false
        undoManager()?.removeAllActions(withTarget: self)
    }

    /// The store throws `VaultError` alone. Anything else leaves the outcome open.
    private static func vaultError(_ error: any Error) -> VaultError {
        error as? VaultError ?? .outcomeUnknown
    }
}
