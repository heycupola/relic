import Foundation
import RelicDesktopCore

/// Who else reads a project: its collaborators, the members who wait for its key, the key itself
/// and its service accounts. Adding a person and creating an account have sheets of their own.
extension ProjectActions {
    // MARK: Questions

    func askToRemove(_ collaborator: Collaborator, from project: Project) {
        let email = collaborator.email
        router.ask(WindowAlert(
            title: "Remove \(email) from “\(project.name.display)”?",
            message: "The project key is replaced, and every secret and its history is encrypted again on this Mac. That can take a few minutes and can’t be undone.",
            confirmation: .init(
                title: "Remove", isDestructive: true,
                action: .removeCollaborator(collaborator.id, from: project.id, email: email)
            )
        ))
    }

    func askToRotateKey(of project: Project) {
        let name = project.name.display
        router.ask(WindowAlert(
            title: "Rotate the key of “\(name)”?",
            message: "Every secret and its history is encrypted again on this Mac. That can take a few minutes and can’t be undone.",
            confirmation: .init(title: "Rotate Key", action: .rotateKey(project.id, name: name))
        ))
    }

    func askToRevoke(_ account: ServiceAccount, in project: Project) {
        let name = account.name
        router.ask(WindowAlert(
            title: "Revoke “\(name)”?",
            message: "Its token stops working at once. This can’t be undone.",
            confirmation: .init(
                title: "Revoke", isDestructive: true,
                action: .revokeServiceAccount(account.id, in: project.id, name: name)
            )
        ))
    }

    // MARK: Collaborators

    /// The pop-up of a collaborator's row. A choice applies at once, in both directions: it is one
    /// person in one row, and the pop-up takes it back.
    func chooseRole(_ role: CollaboratorRole, of collaborator: Collaborator, in project: Project) {
        guard role != collaborator.role, role != .admin, !store.isChanging else { return }
        let id = collaborator.id, email = collaborator.email, projectID = project.id
        Task {
            switch await run(.settingRole(id), { try await self.store.setRole(role, of: id, in: projectID) }) {
            case .success?:
                // The pop-up shows the result. Only VoiceOver needs a word.
                Announcer.announce("\(email) can \(role == .editor ? "edit" : "view")")
            case .failure(let error)?:
                feedback.show(notice("Role wasn’t changed", for: error))
            case nil:
                break
            }
        }
    }

    /// "Give Access" of a member who waits. The store asks for Touch ID or the login password first.
    func giveAccess(to member: WaitingMember, in project: Project) {
        guard !store.isChanging else { return }
        let email = member.email, projectID = project.id
        Task {
            let result = await run(.givingAccess(member.id, in: projectID)) {
                try await self.store.giveAccess(to: member.id, in: projectID)
            }
            switch result {
            case .success?:
                // The row is gone, so the toast says where it went.
                feedback.showToast("Gave \(email) access")
            case .failure(.authenticationCancelled)?, nil:
                // The person knows what they did.
                break
            case .failure(let error)?:
                feedback.show(notice("\(email) wasn’t given access", for: error))
            }
        }
    }

    /// The store has looked at the list after an answer that left doubt. So a result is a result,
    /// and "Check whether it worked" is said only when the list didn't load either.
    func removeCollaborator(_ id: Collaborator.ID, from projectID: Project.ID, email: String) async {
        switch await run(.removingCollaborator(id), { try await self.store.removeCollaborator(id, from: projectID) }) {
        case .success?:
            feedback.showToast("Removed \(email)")
        case .failure(let error)?:
            feedback.show(notice("\(email) wasn’t removed", for: error))
        case nil:
            break
        }
    }

    func rotateKey(of id: Project.ID, name: String) async {
        switch await run(.rotatingKey(id), { try await self.store.rotateKey(of: id) }) {
        case .success?:
            feedback.showToast("Rotated the key of \(name)")
        case .failure(let error)?:
            feedback.show(notice("The key of \(name) wasn’t rotated", for: error))
        case nil:
            break
        }
    }

    /// A removal or a rotation that the app locked over and that didn't happen. The command went on
    /// without the window, so this is said wherever the person is now, with the project's name.
    func showUnfinished(_ change: ProjectStore.UnfinishedChange) {
        switch change {
        case .removal(let collaborator, let projectID):
            feedback.show(Notice(
                title: "\(collaborator.email) wasn’t removed from \(name(of: projectID))",
                message: "The removal didn’t finish while Relic Desktop was locked. Remove them again."
            ))
        case .rotation(let projectID):
            feedback.show(Notice(
                title: "The key of \(name(of: projectID)) wasn’t rotated",
                message: "The rotation didn’t finish while Relic Desktop was locked. Rotate the key again."
            ))
        }
        store.dismissUnfinished()
    }

    // MARK: Service accounts

    func revokeServiceAccount(_ id: ServiceAccount.ID, in projectID: Project.ID, name: String) async {
        let result = await run(.revokingServiceAccount(id)) {
            try await self.store.revokeServiceAccount(id, in: projectID)
        }
        switch result {
        case .success?:
            feedback.showToast("Revoked \(name)")
        case .failure(let error)?:
            feedback.show(notice("\(name) wasn’t revoked", for: error))
        case nil:
            break
        }
    }

    // MARK: Words

    /// A row that is gone says so in the error's own words: the list is loaded again by then, and
    /// "wasn’t removed" would be wrong about somebody who is no longer there.
    private func notice(_ title: String, for error: VaultError) -> Notice {
        switch error {
        case .notFound(.collaborator, _), .notFound(.serviceAccount, _):
            Notice(title: error.title, message: error.message)
        default:
            Notice(title: title, error: error)
        }
    }

    private func name(of projectID: Project.ID) -> String {
        store.project(projectID)?.name.display ?? "the project"
    }
}
