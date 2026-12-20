import AppKit

/// The only clipboard writes in the app. Values are never copied; only an item's opaque reference.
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

    /// After a save, clears the clipboard only if it still holds a value that was just submitted
    /// (for example a pasted API key). Reads once; never monitors.
    @discardableResult
    static func clearIfContains(_ secrets: [String]) -> Bool {
        let pasteboard = NSPasteboard.general
        guard let current = pasteboard.string(forType: .string), !current.isEmpty else { return false }
        let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
        guard secrets.contains(where: { !$0.isEmpty && ($0 == current || $0 == trimmed) }) else { return false }
        pasteboard.clearContents()
        return true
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
