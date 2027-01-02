import AppKit
import RelicDesktopCore
import SwiftUI

/// The app's menus. Items that depend on app state are views, so they update when it changes.
/// Edit > Undo is the system's: it follows the window's undo manager, which holds "Delete Secret".
struct RelicCommands: Commands {
    let environment: AppEnvironment

    var body: some Commands {
        CommandGroup(after: .appInfo) {
            CheckForUpdatesMenuItem(updates: environment.updates)
        }
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { environment.showSettings() }
                .keyboardShortcut(",", modifiers: .command)
            Divider()
            LockMenuItem(environment: environment)
            Divider()
            SessionMenuItems(environment: environment)
        }
        CommandGroup(replacing: .newItem) {
            NewMenuItems(environment: environment)
        }
        CommandGroup(replacing: .saveItem) {
            Button("Close Window") { NSApp.keyWindow?.performClose(nil) }
                .keyboardShortcut("w", modifiers: .command)
        }
        CommandGroup(replacing: .importExport) {
            FileMenuItems(environment: environment)
        }
        CommandGroup(before: .sidebar) {
            SectionMenuItems(environment: environment)
            Divider()
            SortMenu(environment: environment)
            Divider()
            FindMenuItem(environment: environment)
            ReloadMenuItem(environment: environment)
            Divider()
        }
        SidebarCommands()
        SelectionMenus(environment: environment)
        CommandGroup(before: .windowList) {
            Button("Relic") { environment.showMainWindow() }
                .keyboardShortcut("0", modifiers: .command)
        }
        CommandGroup(replacing: .help) {
            Button("Relic Desktop Help") { environment.openHelp() }
        }
    }
}

/// The menus for what is selected in the main window.
private struct SelectionMenus: Commands {
    let environment: AppEnvironment

    var body: some Commands {
        CommandMenu("Vault") {
            VaultMenu(environment: environment)
        }
        CommandMenu("Project") {
            ProjectMenu(environment: environment)
        }
        CommandMenu("Secret") {
            SecretMenu(environment: environment)
        }
    }
}

private struct CheckForUpdatesMenuItem: View {
    let updates: UpdateController

    var body: some View {
        if updates.isAvailable {
            Button("Check for Updates…") { updates.checkForUpdates() }
                .disabled(!updates.canCheckForUpdates)
        }
    }
}

/// In the app menu, because it locks the vault and the projects alike.
private struct LockMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        if environment.store.isUnlocked {
            Button("Lock") { environment.lock() }
                .keyboardShortcut("l", modifiers: .command)
        } else {
            Button("Unlock") { environment.unlock() }
                .keyboardShortcut("l", modifiers: .command)
                .disabled(!environment.store.isConfigured || environment.store.phase == .authenticating)
        }
    }
}

/// The account's commands, the same as in the account bar's menu. They are here too because
/// a full-window state has no account bar.
private struct SessionMenuItems: View {
    let environment: AppEnvironment

    var body: some View {
        let session = SessionCommands(environment: environment)
        MenuBarItem(environment: environment, title: session.changePassword.title, entry: session.changePassword)
        MenuBarItem(environment: environment, title: session.recoveryCode.title, entry: session.recoveryCode)
        MenuBarItem(environment: environment, title: session.approveDevice.title, entry: session.approveDevice)
        MenuBarItem(environment: environment, title: session.allowedEmails.title, entry: session.allowedEmails)
        MenuBarItem(environment: environment, title: session.environmentShares.title, entry: session.environmentShares)
        MenuBarItem(environment: environment, title: session.signOut.title, entry: session.signOut)
    }
}

// MARK: File

private struct NewMenuItems: View {
    let environment: AppEnvironment

    var body: some View {
        let first = environment.newItem
        // The twin of the toolbar's "+".
        Button(first.title + "…") { environment.createNewItem() }
            .keyboardShortcut("n", modifiers: .command)
            .disabled(!canCreate(first))
        MenuBarItem(
            environment: environment,
            title: "New Folder…",
            entry: environmentCommands?.newFolder,
            shortcut: KeyboardShortcut("n", modifiers: [.command, .shift])
        )
        // On a project's page the first item says the same.
        if first.kind != .environment {
            MenuBarItem(
                environment: environment,
                title: "New Environment…",
                entry: projectCommands?.newEnvironment,
                shortcut: KeyboardShortcut("n", modifiers: [.command, .option])
            )
        }
        MenuBarItem(environment: environment, title: "New Project…", entry: newProject)
    }

    /// While the app is locked the command starts unlocking, whatever it would create.
    private func canCreate(_ item: NewItem) -> Bool {
        let store = environment.store
        guard store.isUnlocked else { return store.isConfigured && store.phase != .authenticating }
        return item.isEnabled && !environment.router.isPresenting
    }

    private var projectCommands: ProjectCommands? {
        environment.navigation.frontProject.map { ProjectCommands(environment: environment, project: $0) }
    }

    private var environmentCommands: EnvironmentCommands? {
        let navigation = environment.navigation
        guard let project = navigation.frontProject, let listed = navigation.frontEnvironment else { return nil }
        return EnvironmentCommands(environment: environment, project: project, listed: listed)
    }

    /// The store makes a project only beside a loaded list.
    private var newProject: MenuEntry? {
        let projects = environment.projects
        guard projects.state == .ready else { return nil }
        return MenuEntry(title: "New Project…", isEnabled: !projects.isChanging) {
            environment.router.present(.newProject)
        }
    }
}

/// Import, Export and the commands for Terminal, for the place in front. The Project menu leaves them to this one.
private struct FileMenuItems: View {
    let environment: AppEnvironment

    var body: some View {
        let files = FileCommands(environment: environment)
        MenuBarItem(environment: environment, title: "Import…", entry: files?.importSecrets)
        MenuBarItem(environment: environment, title: "Export…", entry: files?.exportSecrets)
        Divider()
        MenuBarItem(environment: environment, title: "Copy Run Command", entry: files?.copyRun)
        MenuBarItem(environment: environment, title: "Copy Shell Command", entry: files?.copyShell)
    }
}

// MARK: View

private struct SectionMenuItems: View {
    let environment: AppEnvironment

    var body: some View {
        item(.all, key: "1")
        item(.kind("api"), key: "2")
        item(.kind("login"), key: "3")
        item(.kind("secret"), key: "4")
        item(.review, key: "5")
    }

    private func item(_ section: VaultSection, key: KeyEquivalent) -> some View {
        Button(section.title) { environment.select(section) }
            .keyboardShortcut(key, modifiers: .command)
    }
}

/// The order of the list in front: the vault's or the secrets', which are saved apart.
private struct SortMenu: View {
    let environment: AppEnvironment

    var body: some View {
        Menu("Sort By") {
            if case .vault = environment.navigation.front {
                vaultOrders
            } else {
                secretOrders
            }
        }
        .disabled(!hasList)
    }

    /// A project's page has no list to put in order.
    private var hasList: Bool {
        switch environment.navigation.front {
        case .vault, .secrets: true
        case .project, .pending, .projectsFailed: false
        }
    }

    // A toggle in a menu is an item with a checkmark.
    private var vaultOrders: some View {
        let browser = environment.browser
        return ForEach(VaultSort.allCases, id: \.self) { sort in
            Toggle(sort.title, isOn: Binding(
                get: { browser.sort == sort },
                set: { _ in browser.sort = sort }
            ))
        }
    }

    private var secretOrders: some View {
        let secrets = environment.secrets
        return ForEach(SecretSortOrder.allCases, id: \.self) { order in
            Toggle(order.menuTitle, isOn: Binding(
                get: { secrets.sort == order },
                set: { _ in secrets.sort = order }
            ))
            .disabled(order == .dateModified && !hasDates)
        }
    }

    /// An older CLI gives no dates to sort by.
    private var hasDates: Bool {
        guard case .secrets(_, let listed, _) = environment.navigation.front else { return false }
        return environment.secrets.hasDates(in: listed.id)
    }
}

private extension SecretSortOrder {
    var menuTitle: String {
        switch self {
        case .name: "Name"
        case .dateModified: "Date Modified"
        }
    }
}

private struct FindMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        Button("Find") { environment.focusSearch() }
            .keyboardShortcut("f", modifiers: .command)
            .disabled(!environment.canSearch)
    }
}

private struct ReloadMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        Button("Reload") { environment.reload() }
            .keyboardShortcut("r", modifiers: .command)
            .disabled(!environment.store.isUnlocked || environment.store.isRefreshing)
    }
}
