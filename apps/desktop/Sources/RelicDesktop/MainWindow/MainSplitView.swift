import AppKit
import RelicDesktopCore
import SwiftUI

/// The window while there are lists to show: the places, the list of the selected place and what
/// is selected in it. Every sheet and every alert of the window is attached here, so one is never
/// opened over another.
struct MainSplitView: View {
    let environment: AppEnvironment
    @FocusState private var listFocused: Bool

    var body: some View {
        @Bindable var router = environment.router
        NavigationSplitView {
            Sidebar(environment: environment)
                .navigationSplitViewColumnWidth(min: 180, ideal: 220, max: 300)
        } content: {
            ListColumn(environment: environment, listFocus: $listFocused)
                .navigationSplitViewColumnWidth(min: 240, ideal: 300, max: 380)
        } detail: {
            DetailColumn(environment: environment, onSearchSubmit: selectFirstResult)
        }
        .navigationSplitViewStyle(.balanced)
        .background(KeyEventMonitor(handler: handleKey))
        .sheet(item: $router.sheet) { sheet in
            SheetHost(
                environment: environment,
                sheet: sheet,
                onCredentialSaved: showSaved,
                focusList: { listFocused = true }
            )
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
                .disabled(environment.projects.isChanging)
            } else {
                Button(confirmation.title) {
                    environment.actions.perform(confirmation.action)
                }
                .keyboardShortcut(.defaultAction)
                .disabled(environment.projects.isChanging)
            }
        } else {
            Button("OK", role: .cancel) {}
        }
    }

    // MARK: Keys

    /// Esc closes one thing at a time, the nearest first. While a sheet or an alert is up the key
    /// is theirs.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard Key.modifiers(event).isEmpty, event.keyCode == Key.escape, !environment.router.isPresenting else {
            return false
        }
        return environment.closeNearest()
    }

    // MARK: Search

    /// Return in the search field: the first result takes the selection and the list the focus.
    private func selectFirstResult() {
        switch environment.navigation.front {
        case .vault(let section):
            let browser = environment.browser
            let results = VaultBrowser.items(
                in: environment.store.items, of: section, matching: browser.query, sortedBy: browser.sort, now: Date()
            )
            guard let first = results.first else { return }
            browser.selection = first.id
        case .secrets(_, let listed, let folder):
            let groups = environment.secrets.groups(of: listed, folder: folder)
            guard let first = groups.first?.secrets.first else { return }
            environment.secrets.selection = first.id
        case .pending, .projectsFailed, .project:
            return
        }
        listFocused = true
    }

    // MARK: New Credential

    /// The new row is the result of a save. It is selected and in view, and nothing else says so.
    private func showSaved(_ name: String) {
        let browser = environment.browser
        environment.router.closeSheet()
        browser.query = ""
        Announcer.announce("Saved \(name)")
        // The form gives the name and not the reference. The newest item of that name is the new
        // one, unless another reload was running and the list is still the one from before the save.
        guard !environment.store.isRefreshing else { return }
        let saved = environment.store.items
            .filter { $0.name == name }
            .max(by: { $0.updatedAt < $1.updatedAt })
        guard let saved else { return }
        if !browser.section.contains(saved, at: Date()) || !environment.navigation.place.isVault {
            environment.navigation.select(.vault(.all), revealing: true)
        }
        browser.selection = saved.id
        listFocused = true
    }
}
