import AppKit
import RelicDesktopCore
import SwiftUI

/// The app's menus. Items that depend on app state are views, so they update when it changes.
struct RelicCommands: Commands {
    let environment: AppEnvironment

    var body: some Commands {
        CommandGroup(after: .appInfo) {
            CheckForUpdatesMenuItem(updates: environment.updates)
        }
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { environment.showSettings() }
                .keyboardShortcut(",", modifiers: .command)
        }
        CommandGroup(replacing: .newItem) {
            NewCredentialMenuItem(environment: environment)
        }
        CommandGroup(replacing: .saveItem) {
            Button("Close Window") { NSApp.keyWindow?.performClose(nil) }
                .keyboardShortcut("w", modifiers: .command)
        }
        CommandGroup(before: .sidebar) {
            SectionMenuItems(environment: environment)
            Divider()
            SortMenu(browser: environment.browser)
            Divider()
            FindMenuItem(environment: environment)
            ReloadMenuItem(environment: environment)
            Divider()
        }
        SidebarCommands()
        CommandMenu("Vault") {
            LockMenuItem(environment: environment)
            Divider()
            CopyReferenceMenuItem(environment: environment)
        }
        CommandGroup(before: .windowList) {
            Button("Relic") { environment.showMainWindow() }
                .keyboardShortcut("0", modifiers: .command)
        }
        CommandGroup(replacing: .help) {
            Button("Relic Desktop Help") { environment.openHelp() }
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

private struct NewCredentialMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        Button("New Credential") { environment.newCredential() }
            .keyboardShortcut("n", modifiers: .command)
            .disabled(!environment.store.isConfigured)
    }
}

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

private struct SortMenu: View {
    let browser: VaultBrowserModel

    var body: some View {
        Menu("Sort By") {
            ForEach(VaultSort.allCases, id: \.self) { sort in
                // A toggle in a menu is an item with a checkmark.
                Toggle(sort.title, isOn: Binding(
                    get: { browser.sort == sort },
                    set: { _ in browser.sort = sort }
                ))
            }
        }
    }
}

private struct FindMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        Button("Find") { environment.focusSearch() }
            .keyboardShortcut("f", modifiers: .command)
            .disabled(environment.store.phase != .ready)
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

private struct CopyReferenceMenuItem: View {
    let environment: AppEnvironment

    var body: some View {
        Button("Copy Reference") {
            if let item = environment.browser.selectedItem() {
                environment.browser.copyReference(of: item)
            }
        }
        .keyboardShortcut("c", modifiers: [.command, .shift])
        .disabled(environment.browser.selectedItem() == nil)
    }
}
