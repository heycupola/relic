import RelicDesktopCore
import SwiftUI

/// The main window's content: the split view while the vault is open or loads, and one
/// full-window view for every other phase.
struct MainWindowView: View {
    let environment: AppEnvironment

    var body: some View {
        content(for: environment.store.phase)
            .onChange(of: environment.store.phase) { _, phase in
                // The sheet belongs to the split view, which a failed reload takes away.
                if phase != .ready { environment.browser.isAddingCredential = false }
            }
    }

    @ViewBuilder
    private func content(for phase: VaultStore.Phase) -> some View {
        switch phase {
        case .ready, .loading:
            VaultSplitView(environment: environment)
        case .needsSetup, .locked, .authenticating, .failed:
            FullWindowView(environment: environment, phase: phase)
        }
    }
}
