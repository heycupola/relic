import RelicDesktopCore
import SwiftUI

/// The middle column: the items of the selected section, or one text that says why there are none.
struct VaultItemList: View {
    let environment: AppEnvironment
    let listFocus: FocusState<Bool>.Binding

    private var store: VaultStore { environment.store }

    var body: some View {
        // Relative texts go stale. A new minute draws them again without another vault read.
        TimelineView(.everyMinute) { context in
            list(now: context.date)
        }
        .toolbar {
            // Pushes the button to the trailing edge of this column's part of the toolbar.
            ToolbarItem {
                Spacer()
            }
            ToolbarItem {
                Button {
                    environment.newCredential()
                } label: {
                    Label("New Credential", systemImage: "plus")
                }
                .help("New Credential")
                .disabled(store.phase == .loading)
            }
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
                        VaultItemRow(item: item, now: now, showsModified: showsModified)
                            .accessibilityAction(named: "Copy Reference") { copyReference(of: item) }
                            .listRowSeparator(.hidden)
                    }
                }
            }
            .listStyle(.inset)
            .environment(\.defaultMinListRowHeight, 44)
            .focused(listFocus)
            .contextMenu(forSelectionType: VaultItem.ID.self) { ids in
                if let item = target(of: ids) {
                    Button("Copy Reference") { copyReference(of: item) }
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
        .onAppear {
            listFocus.wrappedValue = true
        }
        .onChange(of: store.phase) { _, phase in
            // After the list loads nothing is selected. With the focus here, ↓ selects the first row.
            if phase == .ready { listFocus.wrappedValue = true }
        }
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

    private func placeholder(now: Date) -> VaultListPlaceholder {
        let browser = environment.browser
        let query = browser.query.trimmingCharacters(in: .whitespacesAndNewlines)
        if store.items.isEmpty {
            return VaultListPlaceholder(
                title: "Your vault is empty",
                action: VaultListPlaceholder.Action(title: "New Credential", isProminent: true) {
                    environment.newCredential()
                }
            )
        }
        guard query.isEmpty else {
            if browser.section == .all {
                return VaultListPlaceholder(title: "No results for “\(query)”")
            }
            let elsewhere = VaultBrowser.items(
                in: store.items, of: .all, matching: query, sortedBy: browser.sort, now: now
            )
            return VaultListPlaceholder(
                title: "No results for “\(query)” in \(browser.section.title)",
                // The query stays, and the selection with it when All Items lists the item.
                action: elsewhere.isEmpty ? nil : VaultListPlaceholder.Action(title: "Search All Items") {
                    browser.section = .all
                }
            )
        }
        switch browser.section {
        case .review:
            return VaultListPlaceholder(
                title: "Nothing to review",
                message: "Expired items, items due within 30 days and unreadable certificates appear here."
            )
        case .kind("api"):
            return VaultListPlaceholder(title: "No API keys")
        case .kind("login"):
            return VaultListPlaceholder(title: "No logins")
        case .kind("secret"):
            return VaultListPlaceholder(title: "No secrets")
        case .all, .kind:
            return VaultListPlaceholder(title: "No items")
        }
    }
}

/// One text in the middle of the list column, with a button when there is a next step.
struct VaultListPlaceholder: View {
    struct Action {
        let title: String
        var isProminent = false
        let perform: @MainActor () -> Void
    }

    let title: String
    var message: String?
    var action: Action?

    var body: some View {
        VStack(spacing: 0) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(2)
                .truncationMode(.middle)
            if let message {
                Text(message)
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: 230)
                    .padding(.top, 3)
            }
            if let action {
                button(action)
                    .padding(.top, 12)
            }
        }
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func button(_ action: Action) -> some View {
        if action.isProminent {
            Button(action.title, action: action.perform)
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
        } else {
            Button(action.title, action: action.perform)
        }
    }
}
