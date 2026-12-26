import RelicDesktopCore
import SwiftUI

/// The main window's content: the split view while there are lists to show, and one full-window
/// view for every other phase.
struct MainWindowView: View {
    let environment: AppEnvironment

    var body: some View {
        let showsLists = environment.showsLists
        content(showsLists: showsLists)
            .onChange(of: showsLists) { _, showsLists in
                // Sheets and alerts belong to the split view. Without it they have no window to
                // come back to, and would open again when it returns.
                if !showsLists { environment.router.closeAll() }
            }
    }

    @ViewBuilder
    private func content(showsLists: Bool) -> some View {
        if showsLists {
            MainSplitView(environment: environment)
        } else {
            FullWindowView(environment: environment, phase: environment.store.phase)
        }
    }
}
