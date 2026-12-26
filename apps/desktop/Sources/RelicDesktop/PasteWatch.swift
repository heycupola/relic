import AppKit
import SwiftUI

/// Tells a sheet that the app has sent Paste, so the sheet can note the clipboard's change count
/// when the paste went into one of its secret fields. After the save that count says whether the
/// clipboard still holds what was pasted, and nothing is read from the clipboard to know it.
struct PasteWatch: ViewModifier {
    /// Posted by `Key.handleEditing`, which sends Paste itself where no menu does.
    static let sentByKey = Notification.Name("com.relic.desktop.pasteSentByKey")

    let onPaste: @MainActor () -> Void

    func body(content: Content) -> some View {
        content
            // A menu sends Paste for ⌘V, for the Edit menu and for a field's own menu.
            .onReceive(NotificationCenter.default.publisher(for: NSMenu.didSendActionNotification)) { notification in
                let item = notification.userInfo?["MenuItem"] as? NSMenuItem
                if Self.isPaste(item?.action) { onPaste() }
            }
            .onReceive(NotificationCenter.default.publisher(for: Self.sentByKey)) { _ in
                onPaste()
            }
    }

    private static func isPaste(_ action: Selector?) -> Bool {
        action == #selector(NSText.paste(_:)) || action == #selector(NSTextView.pasteAsPlainText(_:))
    }
}
