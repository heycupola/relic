import AppKit
import SwiftUI

/// Owns the app's main window. The window is created on first use and kept after it closes,
/// so its size, section and scroll position are still there when it opens again.
@MainActor
final class MainWindowController: NSObject, NSWindowDelegate {
    private static let frameName = "RelicMainWindow"
    private static let contentSize = NSSize(width: 1080, height: 700)
    private static let minimumContentSize = NSSize(width: 760, height: 460)

    private unowned let environment: AppEnvironment
    private var window: NSWindow?
    private var activityMonitor: Any?

    /// True from `show()` until the window closes, also while it is in the Dock or the app is hidden.
    private(set) var isOpen = false

    init(environment: AppEnvironment) {
        self.environment = environment
    }

    func show() {
        let window = window ?? makeWindow()
        self.window = window
        isOpen = true
        installActivityMonitor()
        environment.store.noteActivity()
        // An accessory app can't own a normal window, so the policy changes first.
        environment.updateActivationPolicy()
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Puts the cursor in the toolbar's search field, which SwiftUI's `.searchable` adds.
    func focusSearch() {
        guard let window else { return }
        for item in window.toolbar?.items ?? [] {
            if let searchItem = item as? NSSearchToolbarItem {
                searchItem.beginSearchInteraction()
                return
            }
        }
        // Without a search toolbar item, look for the field itself. The toolbar is outside the
        // content view, in its superview.
        if let root = window.contentView?.superview, let field = Self.searchField(in: root) {
            window.makeFirstResponder(field)
        }
    }

    /// The window's own undo manager, which Edit > Undo follows. Nil until the window exists.
    var undoManager: UndoManager? {
        window?.undoManager
    }

    /// The window that a panel is a sheet of. Nil until it exists.
    var sheetParent: NSWindow? { window }

    func windowWillClose(_ notification: Notification) {
        // A shown value isn't left on a window that nobody looks at.
        environment.projects.values.hide()
        isOpen = false
        removeActivityMonitor()
        environment.windowDidClose()
    }

    private func makeWindow() -> NSWindow {
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: Self.contentSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: true
        )
        // The title stays for the Window menu and Mission Control. The selected sidebar row names
        // what the window shows, so the toolbar doesn't repeat it.
        window.title = "Relic"
        window.titleVisibility = .hidden
        window.toolbarStyle = .unified
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.isRestorable = false

        let minimum = Self.minimumContentSize
        let hosting = NSHostingController(
            rootView: MainWindowView(environment: environment)
                .frame(minWidth: minimum.width, minHeight: minimum.height)
        )
        hosting.sizingOptions = [.minSize]
        hosting.sceneBridgingOptions = [.title, .toolbars]
        window.contentViewController = hosting

        // Assigning the content view controller resizes the window to fit it.
        window.setContentSize(Self.contentSize)
        window.contentMinSize = minimum
        window.center()
        window.setFrameUsingName(Self.frameName)
        window.setFrameAutosaveName(Self.frameName)
        window.delegate = self
        return window
    }

    private static func searchField(in view: NSView) -> NSSearchField? {
        if let field = view as? NSSearchField { return field }
        for subview in view.subviews {
            if let field = searchField(in: subview) { return field }
        }
        return nil
    }

    // MARK: Activity

    /// Keeps the vault from locking while someone uses the window. Events pass through unchanged.
    private func installActivityMonitor() {
        guard activityMonitor == nil else { return }
        activityMonitor = NSEvent.addLocalMonitorForEvents(
            matching: [.keyDown, .leftMouseDown, .scrollWheel]
        ) { [weak self] event in
            nonisolated(unsafe) let event = event
            MainActor.assumeIsolated { self?.noteActivity(event) }
            return event
        }
    }

    private func removeActivityMonitor() {
        if let activityMonitor { NSEvent.removeMonitor(activityMonitor) }
        activityMonitor = nil
    }

    private func noteActivity(_ event: NSEvent) {
        guard let window, let source = event.window else { return }
        // A sheet is its own window, and typing in it is use of this one.
        guard source === window || source.sheetParent === window else { return }
        environment.store.noteActivity()
    }
}
