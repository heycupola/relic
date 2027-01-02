import RelicDesktopCore
import SwiftUI

/// The main window's content: the split view while there are lists to show, and one full-window
/// view for every other phase. The window's alerts are attached here, at its root, so that one
/// can also ask in front of a full-window state.
struct MainWindowView: View {
    let environment: AppEnvironment

    var body: some View {
        let showsLists = environment.showsLists
        let router = environment.router
        content(showsLists: showsLists)
            .onChange(of: showsLists) { _, showsLists in
                // A sheet belongs to the split view, and a question that was asked over the lists
                // is about one of their rows. Without the lists they have nothing to come back to,
                // and would open again when the lists return.
                if !showsLists { router.closeAll() }
            }
            .alert(
                Text(verbatim: router.alertTitle),
                isPresented: isAlertPresented,
                presenting: router.alert
            ) { alert in
                alertButtons(alert)
            } message: { alert in
                Text(verbatim: alert.message)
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

    private var isAlertPresented: Binding<Bool> {
        Binding(
            get: { environment.router.alert != nil },
            set: { isPresented in
                if !isPresented { environment.router.closeAlert() }
            }
        )
    }

    /// A question has "Cancel" and the button that confirms it. An alert that only says something
    /// has "OK".
    @ViewBuilder
    private func alertButtons(_ alert: WindowAlert) -> some View {
        if let confirmation = alert.confirmation {
            Button("Cancel", role: .cancel) {}
            if confirmation.isDestructive {
                // The role leaves the default to "Cancel".
                Button(confirmation.title, role: .destructive) {
                    environment.actions.perform(confirmation.action)
                }
                .disabled(isBusy(for: confirmation.action))
            } else {
                Button(confirmation.title) {
                    environment.actions.perform(confirmation.action)
                }
                .keyboardShortcut(.defaultAction)
                .disabled(isBusy(for: confirmation.action))
            }
        } else {
            Button("OK", role: .cancel) {}
        }
    }

    /// One change of a store runs at a time. The button waits for the one before.
    private func isBusy(for action: WindowAlert.Action) -> Bool {
        if case .deleteItem = action { return environment.store.isSaving }
        if case .removeRecoveryCode = action { return environment.recovery.isChanging }
        return environment.projects.isChanging
    }
}
