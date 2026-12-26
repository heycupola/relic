import AppKit
import RelicDesktopCore

/// Puts a secret value on the clipboard: for this Mac only, and marked so that clipboard managers
/// leave it alone. It never reads the clipboard. Core decides when to write and when to clear.
@MainActor
final class SecretPasteboard: SecretClipboard {
    /// The nspasteboard.org marker for a password. Its presence is the mark, so it holds no data.
    private static let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")

    /// The pasteboard's change count after the last write, until that entry was cleared.
    private var writtenChangeCount: Int?

    func write(_ value: SecretValue) {
        let pasteboard = NSPasteboard.general
        // Without this, Universal Clipboard carries the entry to the person's other devices.
        pasteboard.prepareForNewContents(with: .currentHostOnly)
        pasteboard.setString(value.reveal(), forType: .string)
        pasteboard.setData(Data(), forType: Self.concealed)
        writtenChangeCount = pasteboard.changeCount
    }

    func clearIfUnchanged() {
        let pasteboard = NSPasteboard.general
        // Another copy since then, in this app or elsewhere, has replaced the value already.
        if let writtenChangeCount, pasteboard.changeCount == writtenChangeCount {
            pasteboard.clearContents()
        }
        writtenChangeCount = nil
    }
}
