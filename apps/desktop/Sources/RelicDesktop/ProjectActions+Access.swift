import Foundation
import RelicDesktopCore

/// An environment's protection, and the requests and grants to read its values. Approving a
/// request, asking for access and overriding have sheets of their own.
extension ProjectActions {
    // MARK: Protection

    func askToProtect(_ listed: ProjectEnvironment) {
        let name = listed.name.display
        router.ask(WindowAlert(
            title: "Protect “\(name)”?",
            message: "After that nobody reads its values without a grant from another member or an override, you included. Service accounts can’t read it at all.",
            confirmation: .init(title: "Protect", action: .protect(listed.id, name: name))
        ))
    }

    func askToUnprotect(_ listed: ProjectEnvironment, in project: Project) {
        let name = listed.name.display
        router.ask(WindowAlert(
            title: "Remove protection from “\(name)”?",
            message: "Everyone with access to \(project.name.display) can then read its values without asking, and so can its service accounts.",
            confirmation: .init(title: "Unprotect", isDestructive: true, action: .unprotect(listed.id, name: name))
        ))
    }

    /// The "Protection" row is the result, so nothing is said when it worked. Removing protection
    /// asks for Touch ID or the login password in the store, and a cancelled question says nothing.
    func setProtection(_ isProtected: Bool, of id: ProjectEnvironment.ID, name: String) async {
        let result = await run(.settingProtection(id)) {
            try await self.store.setProtection(isProtected, of: id)
        }
        switch result {
        case .success?, .failure(.authenticationCancelled)?, nil:
            break
        case .failure(let error)?:
            feedback.show(Notice(title: isProtected ? "\(name) wasn’t protected" : "\(name) is still protected", error: error))
        }
    }

    // MARK: Requests

    /// Acts at once: it gives nobody a value, and the person can ask again.
    func deny(_ request: AccessRequest, in projectID: Project.ID) {
        let id = request.id, who = AccessText.address(of: request)
        Task {
            switch await run(.denyingAccess(id), { try await self.store.denyAccess(id, in: projectID) }) {
            case .success?:
                feedback.showToast("Denied \(who)’s request")
            case .failure(let error)?:
                feedback.show(accessNotice("The request wasn’t denied", for: error))
            case nil:
                break
            }
        }
    }

    /// The person's own request.
    func withdraw(_ request: AccessRequest, in projectID: Project.ID) {
        let id = request.id
        Task {
            switch await run(.revokingAccess(id), { try await self.store.revokeAccess(id, in: projectID) }) {
            case .success?:
                feedback.showToast("Request withdrawn")
            case .failure(let error)?:
                feedback.show(accessNotice("The request wasn’t withdrawn", for: error))
            case nil:
                break
            }
        }
    }

    // MARK: Grants

    func askToRevoke(_ grant: AccessRequest, in project: Project) {
        let who = AccessText.address(of: grant)
        router.ask(WindowAlert(
            title: "Revoke \(who)’s access to \(grant.environment)?",
            message: "They can’t read its values any more. What they already read stays with them.",
            confirmation: .init(
                title: "Revoke", isDestructive: true, action: .revokeAccess(grant.id, in: project.id, who: who)
            )
        ))
    }

    func revokeAccess(_ id: AccessRequest.ID, in projectID: Project.ID, who: String) async {
        switch await run(.revokingAccess(id), { try await self.store.revokeAccess(id, in: projectID) }) {
        case .success?:
            feedback.showToast("Revoked \(who)’s access")
        case .failure(let error)?:
            feedback.show(accessNotice("\(who)’s access wasn’t revoked", for: error))
        case nil:
            break
        }
    }

    /// The person's own grant. It takes access away from nobody else, so it asks nothing.
    func endAccess(_ grant: AccessRequest, in projectID: Project.ID) {
        let id = grant.id
        Task {
            switch await run(.revokingAccess(id), { try await self.store.revokeAccess(id, in: projectID) }) {
            case .success?:
                feedback.showToast("Access ended")
            case .failure(let error)?:
                feedback.show(accessNotice("Your access wasn’t ended", for: error))
            case nil:
                break
            }
        }
    }

    /// A request that somebody answered meanwhile, or that has ended, has its own words. The store
    /// has loaded the list again by then.
    func accessNotice(_ title: String, for error: VaultError) -> Notice {
        if case .notFound(.request, _) = error { return Notice(title: error.title, message: error.message) }
        return Notice(title: title, error: error)
    }
}
