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
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let environment = AppEnvironment()

    func applicationDidFinishLaunching(_ notification: Notification) {
        environment.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        environment.stop()
    }
}

struct MenuBarLabel: View {
    let store: VaultStore

    var body: some View {
        Image(nsImage: store.isUnlocked ? MenuBarIcon.unlocked : MenuBarIcon.locked)
            .accessibilityLabel(store.isUnlocked ? "Relic, unlocked" : "Relic, locked")
    }
}
