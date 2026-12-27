import RelicDesktopCore

/// What can be done with a project, as the menus offer it. `isAllowed` is what the person may
/// do at all: the menu bar disables the rest and other menus leave it out. A command that changes
/// something is disabled while another change runs.
@MainActor
struct ProjectCommands {
    let environment: AppEnvironment
    let project: Project

    private var permissions: ProjectPermissions { project.permissions }
    private var isFree: Bool { !environment.projects.isChanging }

    var newEnvironment: MenuEntry {
        MenuEntry(title: "New Environment…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.newEnvironment(in: project.id))
        }
    }

    func rename(_ title: String = "Rename…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canRename, isEnabled: isFree) {
            environment.router.present(.renameProject(project.id))
        }
    }

    var copyID: MenuEntry {
        MenuEntry(title: "Copy Project ID") {
            environment.actions.copyID(of: project)
        }
    }

    var move: MenuEntry {
        MenuEntry(title: "Move to Organization…", isAllowed: permissions.canMove, isEnabled: isFree) {
            environment.router.present(.moveProject(project.id))
        }
    }

    /// The person's own previews. Only the project's owner can have any: the server refuses an admin of its
    /// organization too.
    var previews: MenuEntry {
        MenuEntry(title: "Previews…", isAllowed: !project.isShared && !project.isArchived, isEnabled: isFree) {
            environment.router.present(.previews(project.id))
        }
    }

    func archive(_ title: String = "Archive…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canArchive, isEnabled: isFree) {
            environment.actions.askToArchive(project)
        }
    }

    var unarchive: MenuEntry {
        MenuEntry(title: "Unarchive Project", isAllowed: permissions.canUnarchive, isEnabled: isFree) {
            let name = project.name.display
            Task { await environment.actions.unarchive(project.id, name: name) }
        }
    }

    /// The new row is the result, so the page that lists it has to be in front. Without a plan
    /// nobody can be added. What takes access away stays, and is on the pages themselves.
    func addCollaborator(_ title: String = "Add Collaborator…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: project.listsAccessPages, isEnabled: isFree && !isRestricted) {
            environment.navigation.showPart(.collaborators, of: project.id)
            environment.router.present(.addCollaborator(project.id))
        }
    }

    func newServiceAccount(_ title: String = "New Service Account…") -> MenuEntry {
        MenuEntry(
            title: title, isAllowed: project.listsAccessPages,
            isEnabled: isFree && !isRestricted && !lacksServiceAccounts
        ) {
            environment.navigation.showPart(.serviceAccounts, of: project.id)
            environment.router.present(.newServiceAccount(project.id))
        }
    }

    private var isRestricted: Bool { project.isRestricted == true }

    /// Known once the page has asked: an older CLI can't list service accounts and can't create one.
    private var lacksServiceAccounts: Bool {
        environment.projects.serviceAccounts[project.id]?.state == .failed(.unsupportedCLI)
    }

    /// The context menu of the project's row.
    var contextMenu: [[MenuEntry]] {
        [[newEnvironment], [rename(), copyID, move], [previews], [archive(), unarchive]]
    }

    /// "More" on the project's page. "Copy" stands beside the ID there.
    var moreMenu: [[MenuEntry]] {
        [[rename(), move], [previews], [archive()]]
    }
}

/// What can be done with an environment.
@MainActor
struct EnvironmentCommands {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment

    private var permissions: ProjectPermissions { project.permissions }
    private var isFree: Bool { !environment.projects.isChanging }

    var showSecrets: MenuEntry {
        MenuEntry(title: "Show Secrets", isAllowed: !project.isArchived) {
            environment.navigation.showSecrets(of: listed.id)
        }
    }

    /// The new secret's row is the result, so its list has to be in front.
    var newSecret: MenuEntry {
        MenuEntry(title: "New Secret…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.navigation.select(.environment(listed.id), revealing: true)
            environment.router.present(.newSecret(in: listed.id, folder: nil))
        }
    }

    var newFolder: MenuEntry {
        MenuEntry(title: "New Folder…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.newFolder(in: listed.id))
        }
    }

    /// The new rows are the result, as for a new secret.
    var importSecrets: MenuEntry {
        MenuEntry(title: "Import…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.navigation.select(.environment(listed.id), revealing: true)
            environment.actions.chooseImport(into: listed)
        }
    }

    var exportSecrets: MenuEntry {
        MenuEntry(title: "Export…", isAllowed: permissions.canReadValues, isEnabled: isFree) {
            environment.actions.chooseExport(of: listed)
        }
    }

    func rename(_ title: String = "Rename…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.renameEnvironment(listed.id))
        }
    }

    func rotationPolicy(_ title: String = "Rotation Policy…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.environmentRotation(listed.id))
        }
    }

    func delete(_ title: String = "Delete…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canDelete, isEnabled: isFree) {
            environment.actions.askToDelete(listed)
        }
    }

    /// Compares the secrets outside of folders with an earlier time. Everybody who can read may look.
    func timeline(_ title: String = "Timeline…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canReadValues, isEnabled: isFree) {
            environment.router.present(.timeline(listed.id, folder: nil))
        }
    }

    /// Compares the names of its secrets with those of another environment of the project. It only reads, so it
    /// may run beside a change.
    func compare(_ title: String = "Compare…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: project.listedEnvironments.count > 1) {
            environment.router.present(.compare(listed.id))
        }
    }

    var copyRun: MenuEntry {
        .copyRunCommand(for: address, in: project, with: environment.actions)
    }

    var copyShell: MenuEntry {
        .copyShellCommand(for: address, in: project, with: environment.actions)
    }

    private var address: PlaceAddress {
        PlaceAddress(projectID: project.id, environment: listed.name.exact)
    }

    /// Hands a copy of the values to one other account. Only the project's owner can: the CLI refuses an
    /// admin of its organization, a protected environment and a project without a plan.
    func share(_ title: String = "Share…") -> MenuEntry {
        MenuEntry(
            title: title, isAllowed: !project.isShared && !project.isArchived,
            isEnabled: isFree && listed.isProtected != true && project.isRestricted != true
        ) {
            environment.router.present(.shareEnvironment(listed.id))
        }
    }

    /// "Protect…", or "Unprotect…" for a protected environment. For a person who manages the
    /// project, on a CLI that reports protection. Without a plan nothing new gets protected.
    func protection(protect: String = "Protect…", unprotect: String = "Unprotect…") -> MenuEntry {
        let isProtected = listed.isProtected == true
        return MenuEntry(
            title: isProtected ? unprotect : protect,
            isAllowed: project.manages && !project.isArchived && listed.isProtected != nil,
            isEnabled: isFree && (isProtected || project.isRestricted != true)
        ) {
            if isProtected {
                environment.actions.askToUnprotect(listed, in: project)
            } else {
                environment.actions.askToProtect(listed)
            }
        }
    }

    /// The context menu of the environment's row in the sidebar.
    var contextMenu: [[MenuEntry]] {
        [[newSecret, newFolder], [importSecrets, exportSecrets], [timeline(), compare(), share()],
         [copyRun, copyShell], [rename(), rotationPolicy()], [delete()]]
    }

    /// The context menu of the environment's row in the project's list.
    var partContextMenu: [[MenuEntry]] {
        [[showSecrets]] + contextMenu
    }

    /// "More" on the environment's page. "Change…" stands beside the policy there.
    var moreMenu: [[MenuEntry]] {
        [[showSecrets], [timeline(), compare(), share()], [copyRun, copyShell], [rename(), delete()]]
    }
}

/// What can be done with a folder.
@MainActor
struct FolderCommands {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    let folder: ProjectFolder

    private var permissions: ProjectPermissions { project.permissions }
    private var isFree: Bool { !environment.projects.isChanging }

    var newSecret: MenuEntry {
        MenuEntry(title: "New Secret…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.navigation.select(.folder(folder.id, in: listed.id), revealing: true)
            environment.router.present(.newSecret(in: listed.id, folder: folder.id))
        }
    }

    var importSecrets: MenuEntry {
        MenuEntry(title: "Import…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.navigation.select(.folder(folder.id, in: listed.id), revealing: true)
            environment.actions.chooseImport(into: listed, folder: folder)
        }
    }

    var exportSecrets: MenuEntry {
        MenuEntry(title: "Export…", isAllowed: permissions.canReadValues, isEnabled: isFree) {
            environment.actions.chooseExport(of: listed, folder: folder)
        }
    }

    func timeline(_ title: String = "Timeline…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canReadValues, isEnabled: isFree) {
            environment.router.present(.timeline(listed.id, folder: folder.id))
        }
    }

    var copyRun: MenuEntry {
        .copyRunCommand(for: address, in: project, with: environment.actions)
    }

    var copyShell: MenuEntry {
        .copyShellCommand(for: address, in: project, with: environment.actions)
    }

    private var address: PlaceAddress {
        PlaceAddress(projectID: project.id, environment: listed.name.exact, folder: folder.name.exact)
    }

    func rename(_ title: String = "Rename…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.renameFolder(folder.id, in: listed.id))
        }
    }

    func delete(_ title: String = "Delete…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: permissions.canDelete, isEnabled: isFree) {
            environment.actions.askToDelete(folder, in: listed)
        }
    }

    var contextMenu: [[MenuEntry]] {
        [[newSecret], [importSecrets, exportSecrets], [timeline()], [copyRun, copyShell], [rename(), delete()]]
    }
}

private extension MenuEntry {
    /// The command gets the place's secrets, so it is for whoever can read them.
    @MainActor
    static func copyRunCommand(for place: PlaceAddress, in project: Project,
                               with actions: ProjectActions) -> MenuEntry {
        .copyCommand("Copy Run Command", TerminalCommand.run(in: place),
                     isAllowed: project.permissions.canReadValues,
                     toast: "Copied. Add your command after the two dashes.", with: actions)
    }

    @MainActor
    static func copyShellCommand(for place: PlaceAddress, in project: Project,
                                 with actions: ProjectActions) -> MenuEntry {
        .copyCommand("Copy Shell Command", TerminalCommand.shell(in: place),
                     isAllowed: project.permissions.canReadValues, with: actions)
    }
}

/// Import, Export and the commands for Terminal of the menu bar. They are about the place in front, as "+" is:
/// the selected folder, or else the environment.
@MainActor
struct FileCommands {
    let importSecrets: MenuEntry
    let exportSecrets: MenuEntry
    let copyRun: MenuEntry
    let copyShell: MenuEntry

    /// Nil when no environment is in front.
    init?(environment: AppEnvironment) {
        let navigation = environment.navigation
        guard let project = navigation.frontProject, let listed = navigation.frontEnvironment else { return nil }
        if let folder = navigation.frontFolder {
            let commands = FolderCommands(environment: environment, project: project, listed: listed, folder: folder)
            importSecrets = commands.importSecrets
            exportSecrets = commands.exportSecrets
            copyRun = commands.copyRun
            copyShell = commands.copyShell
        } else {
            let commands = EnvironmentCommands(environment: environment, project: project, listed: listed)
            importSecrets = commands.importSecrets
            exportSecrets = commands.exportSecrets
            copyRun = commands.copyRun
            copyShell = commands.copyShell
        }
    }
}
