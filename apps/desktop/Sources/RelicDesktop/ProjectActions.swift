import Foundation
import Observation
import RelicDesktopCore

/// Starts every change of a project that has no sheet of its own, and says how it went: the
/// toast for a result that nothing else on screen shows, the notice for a failure. The menus, the
/// context menus and the buttons all come through here, so each command has one behaviour.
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
    @ObservationIgnored private let vault: VaultStore
    /// The main window's undo manager, for "Undo Delete Secret".
    @ObservationIgnored var undoManager: @MainActor () -> UndoManager? = { nil }

    private(set) var busy: Busy?

    init(store: ProjectStore, vault: VaultStore, navigation: NavigationModel, secrets: SecretsModel,
         router: WindowRouter, feedback: WindowFeedback) {
        self.store = store
        self.vault = vault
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
            }
        }
    }

    /// Runs the change of a sheet. A notice that is still up is about the change before.
    func submit<Output: Sendable>(_ change: @MainActor () async throws -> Output) async -> Submission<Output> {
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
                feedback.show(.outcomeUnknown)
                return .dropped
            default:
                return .failed(error)
            }
        }
    }

    /// Runs a change that was confirmed in an alert or needs no question. Nil after a lock.
    func run<Output: Sendable>(_ busy: Busy,
                               _ change: @MainActor () async throws -> Output) async -> Result<Output, VaultError>? {
        feedback.closeNotice()
        let lockCount = vault.lockCount
        self.busy = busy
        defer { if self.busy == busy { self.busy = nil } }
        do {
            let output = try await change()
            return vault.lockCount == lockCount ? .success(output) : nil
        } catch {
            guard vault.lockCount == lockCount else { return nil }
            let error = Self.vaultError(error)
            return error == .locked ? nil : .failure(error)
        }
    }

    /// For a lock: the change that ran belongs to the session that ended.
    func reset() {
        busy = nil
        undoManager()?.removeAllActions(withTarget: self)
    }

    /// The store throws `VaultError` alone. Anything else leaves the outcome open.
    private static func vaultError(_ error: any Error) -> VaultError {
        error as? VaultError ?? .outcomeUnknown
    }
}
