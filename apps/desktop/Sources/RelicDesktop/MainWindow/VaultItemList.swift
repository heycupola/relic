import RelicDesktopCore
import SwiftUI

/// The list column for a vault place: the items of the selected section, or one text that says
/// why there are none.
struct VaultItemList: View {
    let environment: AppEnvironment
    let listFocus: FocusState<Bool>.Binding

    private var store: VaultStore { environment.store }

    var body: some View {
        // Relative texts go stale. A new minute draws them again without another vault read.
        TimelineView(.everyMinute) { context in
            list(now: context.date)
        }
    }

    private func list(now: Date) -> some View {
        @Bindable var browser = environment.browser
        let isLoading = store.phase == .loading
        let items = isLoading ? [] : VaultBrowser.items(
            in: store.items, of: browser.section, matching: browser.query, sortedBy: browser.sort, now: now
        )
        let showsModified = browser.sort == .updated && browser.section != .review
        return ScrollViewReader { proxy in
            // The list stays in place while it loads and while it is empty, so it keeps the
            // keyboard focus and nothing around it moves.
            List(selection: $browser.selection) {
                if isLoading {
                    ForEach(0 ..< VaultItemSkeletonRow.widths.count, id: \.self) { index in
                        VaultItemSkeletonRow(width: VaultItemSkeletonRow.widths[index])
                            .opacity(1 - Double(index) * 0.13)
                            .listRowSeparator(.hidden)
                            .selectionDisabled()
                    }
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                } else {
                    ForEach(items) { item in
                        VaultItemRow(
                            item: item, now: now, showsModified: showsModified,
                            isDeleting: environment.actions.vaultBusy == .deletingItem(item.id)
                        )
                            .accessibilityAction(named: "Copy Reference") { copyReference(of: item) }
                            .listRowSeparator(.hidden)
                    }
                }
            }
            .listStyle(.inset)
            .environment(\.defaultMinListRowHeight, 44)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                statusLine
            }
            .focused(listFocus)
            .contextMenu(forSelectionType: VaultItem.ID.self) { ids in
                if let item = target(of: ids) {
                    // The command is about the row that was clicked, so that row is selected first.
                    MenuEntries(VaultItemCommands(environment: environment, item: item).contextMenu.map { group in
                        group.map { entry in
                            entry.after { environment.browser.selection = item.id }
                        }
                    })
                }
            } primaryAction: { ids in
                if let item = target(of: ids) { copyReference(of: item) }
            }
            .overlay {
                if !isLoading, items.isEmpty {
                    placeholder(now: now)
                }
            }
            .onChange(of: browser.selection) { _, selected in
                // A click or an arrow key has the row in view already. A new item after a save
                // and the first result of a search may not.
                if let selected { proxy.scrollTo(selected) }
            }
        }
        .onAppear(perform: focusAfterUnlock)
        .onChange(of: store.phase) { focusAfterUnlock() }
    }

    /// After the list loads nothing is selected. With the focus here, ↓ selects the first row.
    private func focusAfterUnlock() {
        guard store.phase == .ready, environment.navigation.takeListFocus() else { return }
        listFocus.wrappedValue = true
    }

    /// The item of a context menu, a double-click or Return. Only one row can be selected.
    private func target(of ids: Set<VaultItem.ID>) -> VaultItem? {
        guard ids.count == 1, let id = ids.first else { return nil }
        return store.items.first { $0.id == id }
    }

    /// Selects the item first, so the toast is about the item that the detail pane shows.
    private func copyReference(of item: VaultItem) {
        environment.browser.selection = item.id
        environment.browser.copyReference(of: item)
    }

    /// Items that the app couldn't read are missing from every section, so every section says so.
    @ViewBuilder
    private var statusLine: some View {
        if store.phase == .ready, store.omitted > 0 {
            StatusLine(
                text: "\(Plural.count(store.omitted, "item")) not shown",
                detail: "Items this app can’t read. The Relic CLI lists them."
            )
        }
    }

    private func placeholder(now: Date) -> ListPlaceholder {
        let browser = environment.browser
        let query = browser.query.trimmingCharacters(in: .whitespacesAndNewlines)
        if case .failed(let error) = store.phase {
            return ListPlaceholder(
                title: "The vault didn’t load",
                message: error.brief,
                action: ListPlaceholder.Action(title: "Reload") { environment.reload() }
            )
        }
        if store.items.isEmpty {
            return ListPlaceholder(
                title: "Your vault is empty",
                action: ListPlaceholder.Action(title: "New Credential", isProminent: true) {
                    environment.createNewItem()
                }
            )
        }
        guard query.isEmpty else {
            if browser.section == .all {
                return ListPlaceholder(title: "No results for “\(query)”")
            }
            let elsewhere = VaultBrowser.items(
                in: store.items, of: .all, matching: query, sortedBy: browser.sort, now: now
            )
            return ListPlaceholder(
                title: "No results for “\(query)” in \(browser.section.title)",
                // The query stays, and the selection with it when All Items lists the item.
                action: elsewhere.isEmpty ? nil : ListPlaceholder.Action(title: "Search All Items") {
                    environment.navigation.select(.vault(.all), revealing: true, keepingQuery: true)
                }
            )
        }
        switch browser.section {
        case .review:
            return ListPlaceholder(
                title: "Nothing to review",
                message: "Expired items, items due within 30 days and unreadable certificates appear here."
            )
        case .kind("api"):
            return ListPlaceholder(title: "No API keys")
        case .kind("login"):
            return ListPlaceholder(title: "No logins")
        case .kind("secret"):
            return ListPlaceholder(title: "No secrets")
        case .all, .kind:
            return ListPlaceholder(title: "No items")
        }
    }
}
