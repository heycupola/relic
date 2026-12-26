import AppKit
import RelicDesktopCore
import SwiftUI

@main
struct RelicDesktopApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        MenuBarExtra {
            PaletteView(environment: appDelegate.environment, presentation: .menuBar)
        } label: {
            MenuBarLabel(store: appDelegate.environment.store)
        }
        .menuBarExtraStyle(.window)
        .commands { RelicCommands(environment: appDelegate.environment) }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let environment = AppEnvironment()

    func applicationDidFinishLaunching(_ notification: Notification) {
        environment.start(launchedAtLogin: Self.wasLaunchedAtLogin())
    }

    /// Clicking the Dock icon, or opening the app again while it runs.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        guard !environment.isMainWindowOpen else { return true }
        environment.showMainWindow()
        return false
    }

    /// Without windows the app stays in the menu bar and keeps listening for agent approvals.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationWillTerminate(_ notification: Notification) {
        environment.stop()
    }

    /// The Apple event that opened the app says when macOS opened it as a login item. The codes are
    /// `kAEOpenApplication`, `keyAEPropData` and `keyAELaunchedAsLogInItem`.
    private static func wasLaunchedAtLogin() -> Bool {
        let openApplication: UInt32 = 0x6F61_7070 // "oapp"
        let propertyData: UInt32 = 0x7072_6474 // "prdt"
        let launchedAsLoginItem: UInt32 = 0x6C67_6974 // "lgit"
        guard let event = NSAppleEventManager.shared().currentAppleEvent,
              event.eventID == openApplication,
              let reason = event.paramDescriptor(forKeyword: propertyData)
        else { return false }
        return reason.enumCodeValue == launchedAsLoginItem
    }
}

struct MenuBarLabel: View {
    let store: VaultStore

    var body: some View {
        Image(nsImage: store.isUnlocked ? MenuBarIcon.unlocked : MenuBarIcon.locked)
            .accessibilityLabel(store.isUnlocked ? "Relic, unlocked" : "Relic, locked")
    }
}
