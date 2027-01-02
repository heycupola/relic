import AppKit
import SwiftUI

/// Owns the Settings window. Each opening gets a fresh view, so no draft path or old error stays.
@MainActor
final class SettingsWindowController: NSObject, NSWindowDelegate {
    /// Tall enough for every section without scrolling, on a screen that has room for it.
    private static let contentSize = NSSize(width: 560, height: 992)
    private static let minimumHeight: CGFloat = 400

    private unowned let environment: AppEnvironment
    private var window: NSWindow?

    /// True from `show()` until the window closes, also while it is in the Dock or the app is hidden.
    private(set) var isOpen = false

    init(environment: AppEnvironment) {
        self.environment = environment
    }

    func show() {
        if !isOpen { self.window = makeWindow() }
        guard let window = self.window else { return }
        isOpen = true
        // An accessory app can't own a normal window, so the policy changes first.
        environment.updateActivationPolicy()
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowWillClose(_ notification: Notification) {
        isOpen = false
        environment.windowDidClose()
    }

    private func makeWindow() -> NSWindow {
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: Self.contentSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: true
        )
        window.title = "Settings"
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.isRestorable = false

        let hosting = NSHostingController(rootView: SettingsView(environment: environment))
        // The window sets the size, and the form scrolls inside it.
        hosting.sizingOptions = []
        window.contentViewController = hosting

        let screenHeight = (NSScreen.main?.visibleFrame.height ?? Self.contentSize.height) - 60
        window.setContentSize(NSSize(
            width: Self.contentSize.width,
            height: max(Self.minimumHeight, min(Self.contentSize.height, screenHeight))
        ))
        // The same minimum and maximum width leaves only the height resizable.
        window.contentMinSize = NSSize(width: Self.contentSize.width, height: Self.minimumHeight)
        window.contentMaxSize = NSSize(width: Self.contentSize.width, height: 10_000)
        window.center()
        window.delegate = self
        return window
    }
}
