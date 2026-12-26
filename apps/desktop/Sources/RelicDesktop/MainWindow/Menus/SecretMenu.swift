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
        Divider()
        item("Edit Value…", commands?.editValue, KeyboardShortcut("e", modifiers: .command))
        item("Rotation Policy…", commands?.rotationPolicy)
        Divider()
        MenuBarItem(
            environment: environment,
            title: "Delete…",
            entry: commands?.delete,
            shortcut: KeyboardShortcut(.delete, modifiers: .command),
            // In a text field ⌘⌫ deletes to the start of the line.
            textCommand: #selector(NSResponder.deleteToBeginningOfLine(_:))
        )
    }

    /// ⇧⌘C copies what is selected. Over a vault place that is the Vault menu's "Copy Reference",
    /// and one shortcut on two items would leave the choice to the system.
    private var copyShortcut: KeyboardShortcut? {
        if case .vault = environment.navigation.front { return nil }
        return KeyboardShortcut("c", modifiers: [.command, .shift])
    }

    private func item(_ title: String, _ entry: MenuEntry?, _ shortcut: KeyboardShortcut? = nil) -> MenuBarItem {
        MenuBarItem(environment: environment, title: title, entry: entry, shortcut: shortcut)
    }
}
