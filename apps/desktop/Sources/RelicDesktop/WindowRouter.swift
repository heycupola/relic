import Foundation
import Observation
import RelicDesktopCore

/// A question that an alert on the window asks, with the words it was asked in.
struct WindowAlert: Equatable {
    /// What the confirming button starts. Names are kept for the toast and the notice, because
    /// the row may be gone when the CLI has answered.
    enum Action: Equatable {
        case deleteSecret(SecretRef, registersUndo: Bool)
        case restoreVersion(Int, of: SecretRef)
        case deleteEnvironment(ProjectEnvironment.ID, name: String)
        case deleteFolder(ProjectFolder.ID, in: ProjectEnvironment.ID, name: String)
        case archive(Project.ID, name: String)
        case unarchive(Project.ID, name: String, price: String)
        case setAccess(OrganizationAccess, of: Project.ID)
        case signOut
        case removeRecoveryCode
        case removeCollaborator(Collaborator.ID, from: Project.ID, email: String)
        case rotateKey(Project.ID, name: String)
        case revokeServiceAccount(ServiceAccount.ID, in: Project.ID, name: String)
        case protect(ProjectEnvironment.ID, name: String)
        case unprotect(ProjectEnvironment.ID, name: String)
        /// `who` is the person in a sentence, for the toast and the notice.
        case revokeAccess(AccessRequest.ID, in: Project.ID, who: String)
        case deleteItem(VaultItem.ID, name: String)
    }

    struct Confirmation: Equatable {
        let title: String
        /// A destructive button leaves the default to "Cancel".
        var isDestructive = false
        let action: Action
    }

    let title: String
    let message: String
    /// Nil for an alert that only says something. Its one button is "OK".
    var confirmation: Confirmation?
}

/// What the access sheet opens on: a request that another member answers, or an override.
enum AccessMode: Hashable {
    case request
    case override
}

/// The one place that opens sheets and alerts. A sheet is attached to the split view. An alert
/// is attached to the window's root, so it can also ask over a full-window state. Never one over
/// the other: a sheet that has to ask does it in its own slot.
@MainActor
@Observable
final class WindowRouter {
    enum Sheet: Hashable, Identifiable {
        case newCredential
        case newSecret(in: ProjectEnvironment.ID, folder: ProjectFolder.ID?)
        case editValue(SecretRef)
        case secretRotation(SecretRef)
        case environmentRotation(ProjectEnvironment.ID)
        case newEnvironment(in: Project.ID)
        case renameEnvironment(ProjectEnvironment.ID)
        case newFolder(in: ProjectEnvironment.ID)
        case renameFolder(ProjectFolder.ID, in: ProjectEnvironment.ID)
        case renameProject(Project.ID)
        case newProject
        case moveProject(Project.ID)
        case changePassword
        /// The same sheet, open on the way that needs no old password.
        case resetPassword
        /// Creates or replaces it, and shows it once.
        case recoveryCode
        case checkRecoveryCode
        case approveDevice
        case allowedEmails
        case environmentShares
        case shareEnvironment(ProjectEnvironment.ID)
        case addCollaborator(Project.ID)
        case newServiceAccount(Project.ID)
        case previews(Project.ID)
        case approveAccess(AccessRequest.ID, in: Project.ID)
        case access(SecretRef, AccessMode)
        case editItem(VaultItem.ID)
        case itemExpiry(VaultItem.ID)
        case linkItem(VaultItem.ID)
        /// The path of a file that the person chose in the open panel.
        case importSecrets(path: String, in: ProjectEnvironment.ID, folder: ProjectFolder.ID?)
        case timeline(ProjectEnvironment.ID, folder: ProjectFolder.ID?)
        case compare(ProjectEnvironment.ID)

        var id: Sheet { self }
    }

    /// Set to nil by the sheet's own dismissal. Open one with `present`.
    var sheet: Sheet? {
        didSet {
            if sheet == nil { askWaitingSoon() }
        }
    }

    private(set) var alert: WindowAlert?
    /// The last alert's title. The alert keeps it while it closes.
    private(set) var alertTitle = ""
    /// A question from a command that already runs, until the window is free to ask it.
    @ObservationIgnored private var waiting: WindowAlert?

    /// True while a panel of the system is a sheet of the window. `FilePanels` opens it, and nothing else may
    /// open over it.
    var isChoosingFile = false {
        didSet {
            if !isChoosingFile { askWaitingSoon() }
        }
    }

    var isPresenting: Bool { sheet != nil || alert != nil || isChoosingFile }

    func present(_ sheet: Sheet) {
        guard !isPresenting else { return }
        self.sheet = sheet
    }

    /// Asks, unless a sheet or another alert is up: a click can't have meant to ask over those.
    func ask(_ alert: WindowAlert) {
        guard !isPresenting else { return }
        alertTitle = alert.title
        self.alert = alert
    }

    /// For the answer of a command that is under way, such as a price to confirm. It can arrive
    /// while a sheet is open, and then waits until the sheet is closed.
    func askWhenFree(_ alert: WindowAlert) {
        if isPresenting {
            waiting = alert
        } else {
            ask(alert)
        }
    }

    func closeSheet() {
        sheet = nil
    }

    func closeAlert() {
        alert = nil
        askWaitingSoon()
    }

    /// For a lock, and when the split view leaves the window.
    func closeAll() {
        waiting = nil
        sheet = nil
        alert = nil
    }

    /// Not in the same turn: the window is still taking the sheet or the alert away, and an alert
    /// that is asked for meanwhile may never show.
    private func askWaitingSoon() {
        guard waiting != nil else { return }
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard let self, !self.isPresenting, let next = self.waiting else { return }
            self.waiting = nil
            self.ask(next)
        }
    }
}
