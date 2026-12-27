import SwiftUI

/// The Vault menu: the selected item of the vault list in front.
struct VaultMenu: View {
    let environment: AppEnvironment

    var body: some View {
        let commands = commands
        item("Copy Reference", commands?.copyReference, KeyboardShortcut("c", modifiers: [.command, .shift]))
        item("Copy Connect Command", commands?.copyConnect)
        Divider()
        item("Edit…", commands?.edit, KeyboardShortcut("e", modifiers: .command))
        item("Link to Environment…", commands?.link)
        item("Expiration…", commands?.expiration())
        Divider()
        MenuBarItem(
            environment: environment,
            title: "Delete…",
            entry: commands?.delete,
            shortcut: overVault(KeyboardShortcut(.delete, modifiers: .command)),
            textCommand: MenuBarItem.deleteLineInText
        )
    }

    private var isVaultInFront: Bool {
        if case .vault = environment.navigation.front { true } else { false }
    }

    /// The selection stays in the model while a project is in front. The commands are for a row
    /// that is on screen.
    private var commands: VaultItemCommands? {
        guard isVaultInFront, let item = environment.browser.selectedItem() else { return nil }
        return VaultItemCommands(environment: environment, item: item)
    }

    /// ⇧⌘C, ⌘E and ⌘⌫ act on what is selected. Over a project that is a secret, and the keys are
    /// the Secret menu's: one shortcut on two items would leave the choice to the system.
    private func overVault(_ shortcut: KeyboardShortcut) -> KeyboardShortcut? {
        isVaultInFront ? shortcut : nil
    }

    private func item(_ title: String, _ entry: MenuEntry?, _ shortcut: KeyboardShortcut? = nil) -> MenuBarItem {
        MenuBarItem(environment: environment, title: title, entry: entry, shortcut: shortcut.flatMap(overVault))
    }
}
