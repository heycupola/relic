import AppKit

/// The Relic mark as a menu bar template image, matching the small-size mark in
/// apps/web/public/icon.svg. Every edge lands on a whole point, so it stays sharp at 1x and 2x.
@MainActor
enum MenuBarIcon {
    static let locked = make(unlocked: false)
    /// Adds a dot beside the mark, so an unlocked vault is visible without relying on color.
    static let unlocked = make(unlocked: true)

    private static let markSize: CGFloat = 15
    private static let dotSize: CGFloat = 4
    private static let dotGap: CGFloat = 2

    private static let corners: [(CGFloat, CGFloat)] = [
        (0, 10), (0, 0), (10, 0), (10, 10), (4, 10), (4, 4),
        (6, 4), (6, 8), (8, 8), (8, 2), (2, 2), (2, 10),
    ]

    private static func make(unlocked: Bool) -> NSImage {
        let width = unlocked ? markSize + dotGap + dotSize : markSize
        let image = NSImage(size: NSSize(width: width, height: markSize), flipped: true) { _ in
            let unit = markSize / 10
            let path = NSBezierPath()
            for (index, corner) in corners.enumerated() {
                let point = NSPoint(x: corner.0 * unit, y: corner.1 * unit)
                if index == 0 { path.move(to: point) } else { path.line(to: point) }
            }
            path.close()
            NSColor.black.setFill()
            path.fill()
            if unlocked {
                NSBezierPath(ovalIn: NSRect(
                    x: markSize + dotGap, y: 0, width: dotSize, height: dotSize
                )).fill()
            }
            return true
        }
        image.isTemplate = true
        return image
    }
}
