import RelicDesktopCore
import SwiftUI

/// The Project menu: the project of the place in front, its environment and its folder.
struct ProjectMenu: View {
    let environment: AppEnvironment

    var body: some View {
        projectItems
        Divider()
        environmentItems
        Divider()
        folderItems
    }

    @ViewBuilder
    private var projectItems: some View {
        let project = projectCommands
        item("Rename Project…", project?.rename("Rename Project…"))
        item("Copy Project ID", project?.copyID)
        item("Move to Organization…", project?.move)
        item("Previews…", project?.previews)
        archiveItem(project)
        Divider()
        item("Add Collaborator…", project?.addCollaborator())
        item("New Service Account…", project?.newServiceAccount())
    }

    @ViewBuilder
    private var environmentItems: some View {
        let listed = environmentCommands
        item("Rename Environment…", listed?.rename("Rename Environment…"))
        item("Environment Rotation Policy…", listed?.rotationPolicy("Environment Rotation Policy…"))
        item("Environment Timeline…", listed?.timeline("Environment Timeline…"))
        item("Compare Environment…", listed?.compare("Compare Environment…"))
        item("Share Environment…", listed?.share("Share Environment…"))
        // One place for the two commands: a protected environment can only lose its protection.
        let protection = listed?.protection(protect: "Protect Environment…", unprotect: "Unprotect Environment…")
        item(protection?.title ?? "Protect Environment…", protection)
        item("Delete Environment…", listed?.delete("Delete Environment…"))
    }

    @ViewBuilder
    private var folderItems: some View {
        let folder = folderCommands
        item("Folder Timeline…", folder?.timeline("Folder Timeline…"))
        item("Rename Folder…", folder?.rename("Rename Folder…"))
        item("Delete Folder…", folder?.delete("Delete Folder…"))
    }

    /// One place for the two commands, as "Lock" and "Unlock" share theirs: an archived project
    /// can only be unarchived, and any other only archived.
    private func archiveItem(_ project: ProjectCommands?) -> MenuBarItem {
        if let project, project.project.isArchived {
            return item("Unarchive Project", project.unarchive)
        }
        return item("Archive Project…", project?.archive("Archive Project…"))
    }

    private func item(_ title: String, _ entry: MenuEntry?) -> MenuBarItem {
        MenuBarItem(environment: environment, title: title, entry: entry)
    }

    private var projectCommands: ProjectCommands? {
        environment.navigation.frontProject.map { ProjectCommands(environment: environment, project: $0) }
    }

    /// The selected environment, the one of the selected folder, or the one selected on the project's page.
    private var environmentCommands: EnvironmentCommands? {
        let navigation = environment.navigation
        guard let project = navigation.frontProject, let listed = navigation.frontEnvironment else { return nil }
        return EnvironmentCommands(environment: environment, project: project, listed: listed)
    }

    private var folderCommands: FolderCommands? {
        let navigation = environment.navigation
        guard let project = navigation.frontProject, let listed = navigation.frontEnvironment,
              let folder = navigation.frontFolder else { return nil }
        return FolderCommands(environment: environment, project: project, listed: listed, folder: folder)
    }
}
