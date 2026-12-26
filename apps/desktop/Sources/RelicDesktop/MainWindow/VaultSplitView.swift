import RelicDesktopCore
import SwiftUI

/// The window while the vault is open or loads: sections, their items and the selected item.
struct VaultSplitView: View {
    let environment: AppEnvironment
    @FocusState private var listFocused: Bool

    var body: some View {
        @Bindable var browser = environment.browser
        NavigationSplitView {
            VaultSidebar(environment: environment)
                .navigationSplitViewColumnWidth(min: 180, ideal: 200, max: 260)
        } content: {
            VaultItemList(environment: environment, listFocus: $listFocused)
                .navigationSplitViewColumnWidth(min: 240, ideal: 290, max: 380)
        } detail: {
            VaultDetailColumn(environment: environment, onSearchSubmit: selectFirstResult)
        }
        .navigationSplitViewStyle(.balanced)
        .sheet(isPresented: $browser.isAddingCredential) {
            AddCredentialView(
                store: environment.store,
                settings: environment.settings,
                initialName: "",
                initialKind: sheetKind,
                onCancel: { environment.browser.isAddingCredential = false },
                onSaved: showSaved
            )
            .frame(width: AddCredentialView.sheetSize.width, height: AddCredentialView.sheetSize.height)
            .modifier(FittedSheet())
        }
    }

    /// The sheet opens on the kind of the selected section, when the app can create that kind.
    private var sheetKind: CredentialKind {
        if case .kind(let rawValue) = environment.browser.section, let kind = CredentialKind(rawValue: rawValue) {
            return kind
        }
        return .api
    }

    /// Return in the search field: the first result takes the selection and the list the focus.
    private func selectFirstResult() {
        let browser = environment.browser
        let results = VaultBrowser.items(
            in: environment.store.items, of: browser.section, matching: browser.query, sortedBy: browser.sort,
            now: Date()
        )
        guard let first = results.first else { return }
        browser.selection = first.id
        listFocused = true
    }

    /// The new row is the result of a save. It is selected and in view, and nothing else says so.
    private func showSaved(_ name: String) {
        let browser = environment.browser
        browser.isAddingCredential = false
        browser.query = ""
        Announcer.announce("Saved \(name)")
        // The form gives the name and not the reference. The newest item of that name is the new
        // one, unless another reload was running and the list is still the one from before the save.
        guard !environment.store.isRefreshing else { return }
        let saved = environment.store.items
            .filter { $0.name == name }
            .max(by: { $0.updatedAt < $1.updatedAt })
        guard let saved else { return }
        if !browser.section.contains(saved, at: Date()) { browser.section = .all }
        browser.selection = saved.id
        listFocused = true
    }
}

/// From macOS 15 a sheet is as wide as the system's forms unless it is told to fit its content.
/// With the fixed frame on the content, a fitted sheet has that size and can't be resized.
private struct FittedSheet: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content.presentationSizing(.fitted)
        } else {
            content
        }
    }
}
