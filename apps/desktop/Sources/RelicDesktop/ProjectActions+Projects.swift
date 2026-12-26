import Foundation
import RelicDesktopCore

/// Environments, folders and the project itself.
extension ProjectActions {
    // MARK: Questions

    /// The CLI deletes only what is empty, so what the app knows to be there is said before it is asked.
    func askToDelete(_ environment: ProjectEnvironment) {
        let name = environment.name.display
        let folders = environment.folders.count
        let secrets = secretCount(in: environment.id, folder: nil) ?? 0
        if folders == 0, secrets == 0 {
            router.ask(deleteQuestion(name, .deleteEnvironment(environment.id, name: name)))
        } else {
            router.ask(blockedDelete(name, folders: folders, secrets: secrets))
        }
    }

    func askToDelete(_ folder: ProjectFolder, in environment: ProjectEnvironment) {
        let name = folder.name.display
        let secrets = secretCount(in: environment.id, folder: folder) ?? 0
        if secrets == 0 {
            router.ask(deleteQuestion(name, .deleteFolder(folder.id, in: environment.id, name: name)))
        } else {
            router.ask(blockedDelete(name, folders: 0, secrets: secrets))
        }
    }

    func askToArchive(_ project: Project) {
        let name = project.name.display
        router.ask(WindowAlert(
            title: "Archive “\(name)”?",
            message: "Its secrets can’t be read or changed while it is archived.",
            confirmation: .init(title: "Archive", isDestructive: true, action: .archive(project.id, name: name))
        ))
    }

    /// The "Every member" pop-up. Less access applies at once, more access asks first.
    func chooseAccess(_ access: OrganizationAccess, of project: Project) {
        guard let current = project.organizationAccess, access != current else { return }
        guard access.rank > current.rank else {
            Task { await setAccess(access, of: project.id) }
            return
        }
        let organization = project.organization?.name ?? "the organization"
        let name = project.name.display
        router.ask(WindowAlert(
            title: "Let every member of \(organization) \(access == .editor ? "edit" : "view") “\(name)”?",
            message: access == .editor
                ? "They will be able to read and change every secret in it."
                : "They will be able to read every secret in it.",
            confirmation: .init(title: "Give Access", action: .setAccess(access, of: project.id))
        ))
    }

    private func deleteQuestion(_ name: String, _ action: WindowAlert.Action) -> WindowAlert {
        WindowAlert(
            title: "Delete “\(name)”?",
            message: "This can’t be undone. The history of the secrets that were deleted from it goes too.",
            confirmation: .init(title: "Delete", isDestructive: true, action: action)
        )
    }

    /// Only the part that applies: "2 folders and 15 secrets", "2 folders", "1 secret".
    private func blockedDelete(_ name: String, folders: Int, secrets: Int) -> WindowAlert {
        var parts: [String] = []
        if folders > 0 { parts.append(Plural.count(folders, "folder")) }
        if secrets > 0 { parts.append(Plural.count(secrets, "secret")) }
        let contents = parts.joined(separator: " and ")
        return WindowAlert(
            title: "“\(name)” can’t be deleted yet",
            message: "It still has \(contents). Delete \(folders + secrets == 1 ? "it" : "them") first."
        )
    }

    /// The secrets of an environment, or of one of its folders, in the loaded list. Nil when the
    /// list isn't loaded: the CLI then decides.
    private func secretCount(in environmentID: ProjectEnvironment.ID, folder: ProjectFolder?) -> Int? {
        guard let content = store.contents[environmentID], content.state == .ready else { return nil }
        guard let folder else { return content.secrets.count + content.omitted }
        return content.secrets.filter { $0.folder == folder.name }.count
    }

    // MARK: Changes

    func deleteEnvironment(_ id: ProjectEnvironment.ID, name: String) async {
        let projectID = store.environment(id)?.project.id
        switch await run(.deletingEnvironment(id), { try await self.store.deleteEnvironment(id) }) {
        case .success?:
            if let projectID, isInFront(environment: id) { navigation.select(.project(projectID), revealing: true) }
            feedback.showToast("Deleted \(name)")
        case .failure(let error)?:
            feedback.show(Notice(title: "“\(name)” wasn’t deleted", error: error, message: ErrorText.deleting(error)))
        case nil:
            break
        }
    }

    func deleteFolder(_ id: ProjectFolder.ID, in environmentID: ProjectEnvironment.ID, name: String) async {
        switch await run(.deletingFolder(id), { try await self.store.deleteFolder(id, in: environmentID) }) {
        case .success?:
            if navigation.place == .folder(id, in: environmentID) {
                navigation.select(.environment(environmentID), revealing: true)
            }
            feedback.showToast("Deleted \(name)")
        case .failure(let error)?:
            feedback.show(Notice(title: "“\(name)” wasn’t deleted", error: error, message: ErrorText.deleting(error)))
        case nil:
            break
        }
    }

    func archive(_ id: Project.ID, name: String) async {
        switch await run(.archiving(id), { try await self.store.archiveProject(id) }) {
        case .success?:
            // The project stays selected, so its new section has to be open.
            navigation.setExpanded(true, .projects(.archived))
            if navigation.frontProject?.id == id { navigation.select(.project(id)) }
            feedback.showToast("Archived \(name)")
        case .failure(let error)?:
            feedback.show(Notice(title: "\(name) wasn’t archived", error: error, message: ErrorText.archiving(error)))
        case nil:
            break
        }
    }

    /// Starts at once: unarchiving destroys nothing. When it costs money the CLI answers with the
    /// price first, and an alert asks.
    func unarchive(_ id: Project.ID, name: String, confirmedPrice: String? = nil) async {
        let result = await run(.unarchiving(id)) {
            try await self.store.unarchiveProject(id, confirmedPrice: confirmedPrice)
        }
        switch result {
        case .success?:
            navigation.select(.project(id), revealing: true)
            feedback.showToast("Unarchived \(name)")
        case .failure(.paymentConfirmationNeeded(let price))?:
            router.askWhenFree(WindowAlert(
                title: "Unarchive “\(name)”?",
                message: price,
                confirmation: .init(title: "Confirm", action: .unarchive(id, name: name, price: price))
            ))
        case .failure(let error)?:
            feedback.show(Notice(title: "\(name) wasn’t unarchived", error: error))
        case nil:
            break
        }
    }

    func setAccess(_ access: OrganizationAccess, of id: Project.ID) async {
        switch await run(.settingAccess(id), { try await self.store.setOrganizationAccess(access, of: id) }) {
        case .success?, nil:
            break
        case .failure(let error)?:
            feedback.show(Notice(title: "Access wasn’t changed", error: error))
        }
    }

    func copyID(of project: Project) {
        Pasteboard.copyText(project.id)
        feedback.showToast("Copied project ID")
    }

    /// Whether the place in front is an environment or one of its folders.
    private func isInFront(environment id: ProjectEnvironment.ID) -> Bool {
        switch navigation.place {
        case .environment(let selected), .folder(_, let selected): selected == id
        case .vault, .project, .projectsFailed: false
        }
    }
}

private extension OrganizationAccess {
    var rank: Int {
        switch self {
        case .none: 0
        case .viewer: 1
        case .editor: 2
        }
    }
}
