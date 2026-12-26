import AppKit
import SwiftUI

/// One item of the menu bar for a command of the main window. Where other menus leave a command
/// out, the menu bar shows it disabled: what the person may not use, what waits for another
/// change, and what has nothing in front to act on, which is a nil `entry`.
struct MenuBarItem: View {
    let environment: AppEnvironment
    let title: String
    let entry: MenuEntry?
    var shortcut: KeyboardShortcut?
    /// What the shortcut does in a text field, when the system's fields use the same keys.
    var textCommand: Selector?

    var body: some View {
        Button(title, action: perform)
            .keyboardShortcut(shortcut)
            .disabled(!isEnabled)
    }

    private var isEnabled: Bool {
        guard let entry, entry.isAllowed, entry.isEnabled else { return false }
        // A sheet or an alert has the window.
        return !environment.router.isPresenting
    }

    private func perform() {
        // A menu's key comes before a text field's own, and would take it from every field.
        if let textCommand, Self.shortcutWasTypedIntoText {
            NSApp.sendAction(textCommand, to: nil, from: nil)
            return
        }
        // The window may be closed, or behind Settings.
        environment.showMainWindow()
        entry?.perform()
    }

    /// False for an item that was chosen from the open menu, whatever has the keyboard.
    private static var shortcutWasTypedIntoText: Bool {
        guard let event = NSApp.currentEvent, event.type == .keyDown,
              event.modifierFlags.contains(.command) else { return false }
        return NSApp.keyWindow?.firstResponder is NSText
    }
}
