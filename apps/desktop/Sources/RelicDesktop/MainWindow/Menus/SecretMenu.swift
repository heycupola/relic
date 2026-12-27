import AppKit
import SwiftUI

/// The Secret menu: the selected secret of the list in front.
struct SecretMenu: View {
    let environment: AppEnvironment

    var body: some View {
        let commands = environment.selectedSecret.map { SecretCommands(environment: environment, context: $0) }
        let toggle = commands?.toggleValue
        item(toggle?.title ?? "Show Value", toggle, KeyboardShortcut("y", modifiers: .command))
        item("Copy Value", commands?.copyValue, copyShortcut)
        item("Copy as KEY=value", commands?.copyEnvLine, KeyboardShortcut("c", modifiers: [.command, .shift, .option]))
        item("Copy Key", commands?.copyKey)
        let access = commands?.requestAccess
        item(access?.title ?? "Request Access…", access)
        Divider()
        item("Edit Value…", commands?.editValue, unlessVault(KeyboardShortcut("e", modifiers: .command)))
        item("Rotation Policy…", commands?.rotationPolicy)
        Divider()
        MenuBarItem(
            environment: environment,
            title: "Delete…",
            entry: commands?.delete,
            shortcut: unlessVault(KeyboardShortcut(.delete, modifiers: .command)),
            textCommand: MenuBarItem.deleteLineInText
        )
    }

    /// ⇧⌘C copies what is selected. Over a vault place that is the Vault menu's "Copy Reference",
    /// and one shortcut on two items would leave the choice to the system.
    private var copyShortcut: KeyboardShortcut? {
        unlessVault(KeyboardShortcut("c", modifiers: [.command, .shift]))
    }

    /// ⌘E and ⌘⌫ act on what is selected too. Over a vault place they are the Vault menu's.
    private func unlessVault(_ shortcut: KeyboardShortcut) -> KeyboardShortcut? {
        if case .vault = environment.navigation.front { return nil }
        return shortcut
    }

    private func item(_ title: String, _ entry: MenuEntry?, _ shortcut: KeyboardShortcut? = nil) -> MenuBarItem {
        MenuBarItem(environment: environment, title: title, entry: entry, shortcut: shortcut)
    }
}

extension MenuBarItem {
    /// What ⌘⌫ does in a text field: it deletes to the start of the line. Both "Delete…" items
    /// give the key back to a field that has the keyboard.
    static let deleteLineInText = #selector(NSResponder.deleteToBeginningOfLine(_:))
}
