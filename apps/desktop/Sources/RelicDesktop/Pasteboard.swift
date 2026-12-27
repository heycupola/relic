import AppKit

/// The clipboard writes for what isn't secret: a vault item's opaque reference, a secret's key,
/// a project's ID, the fingerprint of the person's own key, a command for Terminal. A project
/// secret's value goes through `SecretPasteboard`. Nothing in the app reads the clipboard.
@MainActor
enum Pasteboard {
    /// Clipboard managers that honor nspasteboard.org conventions skip transient entries.
    private static let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")

    static func copyReference(_ reference: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(reference, forType: .string)
        pasteboard.setData(Data(), forType: transient)
    }

    /// A name or an ID, as plain text.
    static func copyText(_ text: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
    }

    /// Counts the writes to the clipboard, by any app. It says whether the clipboard changed,
    /// without anything being read from it.
    static var changeCount: Int {
        NSPasteboard.general.changeCount
    }

    /// Clears the clipboard when nothing was copied since `changeCount` was taken: it then still
    /// holds the value that was pasted into a sheet at that time.
    static func clear(ifUnchangedSince changeCount: Int) {
        let pasteboard = NSPasteboard.general
        if pasteboard.changeCount == changeCount { pasteboard.clearContents() }
    }
}

@MainActor
enum Announcer {
    static func announce(_ message: String) {
        NSAccessibility.post(
            element: NSApp as Any,
            notification: .announcementRequested,
            userInfo: [
                .announcement: message,
                .priority: NSAccessibilityPriorityLevel.high.rawValue,
            ]
        )
    }
}
