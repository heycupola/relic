import AppKit
import RelicDesktopCore
import SwiftUI

enum PalettePresentation {
    case menuBar
    case panel(close: () -> Void)
}

struct PaletteView: View {
    static let size = CGSize(width: 640, height: 440)

    let environment: AppEnvironment
    let presentation: PalettePresentation

    enum Mode: Equatable {
        case search
        case add(prefillName: String)
    }

    @State private var mode: Mode = .search
    /// Whether the kind in the form has a value to generate, for the hint about ⌘G.
    @State private var canGenerate = true
    @State private var query = ""
    @State private var kindFilter: KindFilter = .all
    @State private var reviewOnly = false
    @State private var selectionID: VaultItem.ID?
    @State private var toast: String?
    @State private var toastTask: Task<Void, Never>?
    @FocusState private var searchFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme

    private var store: VaultStore { environment.store }

    var body: some View {
        // Local time updates don't trigger another vault read or reset the idle timer.
        TimelineView(.everyMinute) { context in
            content(now: context.date)
        }
    }

    private func content(now: Date) -> some View {
        let results = VaultSearch.results(for: query, in: store.items, kind: kindFilter,
                                          reviewAt: reviewOnly ? now : nil)
        let selected = selectionID.flatMap { id in results.first { $0.id == id } } ?? results.first
        return VStack(spacing: 0) {
            switch mode {
            case .search:
                searchHeader(now: now)
                Divider()
                searchContent(results: results, selected: selected, now: now)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            case .add(let prefillName):
                AddCredentialView(
                    store: store,
                    settings: environment.settings,
                    initialName: prefillName,
                    onKindChange: { canGenerate = $0.generatedField != nil },
                    onCancel: { returnToSearch() },
                    onSaved: { name in
                        clearFilters()
                        returnToSearch()
                        showToast("Saved “\(name)”")
                    }
                )
            }
            Divider()
            footer(results: results, selected: selected)
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .background(KeyEventMonitor { handleKey($0, results: results, selected: selected) })
        .onAppear {
            store.noteActivity()
            searchFocused = true
        }
        .onChange(of: store.lockCount) {
            if case .add = mode { mode = .search }
            clearFilters()
            toastTask?.cancel()
            toast = nil
        }
        .onChange(of: store.phase) { _, phase in
            announce(phase)
            if phase == .ready { searchFocused = true }
        }
    }

    // MARK: Search

    private func searchHeader(now: Date) -> some View {
        let count = store.items.count(where: { $0.expiry?.status(at: now).needsReview == true })
        return VStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                TextField("Search credentials", text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 17, weight: .regular))
                    .tracking(RelicTheme.titleTracking)
                    .focused($searchFocused)
                    .autocorrectionDisabled()
                    .disabled(store.phase != .ready || store.items.isEmpty)
                    .accessibilityLabel("Search credentials by name or kind")
                    .onChange(of: query) { selectionID = nil }
                if store.isRefreshing, store.phase == .ready {
                    DotSpinner(shape: .bits, label: "Refreshing")
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(RelicTheme.groupBackground(for: colorScheme))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(RelicTheme.groupBorder(for: colorScheme), lineWidth: 1)
            )

            HStack(spacing: 8) {
                Picker("Kind", selection: $kindFilter) {
                    ForEach(KindFilter.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .controlSize(.small)
                .frame(width: 240)
                .disabled(store.phase != .ready || store.items.isEmpty)
                .help("Filter by kind (⌘1–⌘4)")
                .onChange(of: kindFilter) { selectionID = nil }

                Spacer(minLength: 8)

                if store.items.contains(where: { $0.expiry != nil }) {
                    Toggle(isOn: $reviewOnly) {
                        Label("Review \(count)", systemImage: "calendar.badge.clock")
                            .monospacedDigit()
                    }
                    .toggleStyle(.button)
                    .controlSize(.small)
                    .tint(RelicTheme.electric)
                    .help("Expired, due in 30 days, or unreadable certificates (⌘5)")
                    .accessibilityLabel("Review expiring credentials, \(count) across the vault")
                    .onChange(of: reviewOnly) { selectionID = nil }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    @ViewBuilder
    private func searchContent(results: [VaultItem], selected: VaultItem?, now: Date) -> some View {
        switch store.phase {
        case .needsSetup(let error):
            StateMessageView(
                symbol: "terminal",
                title: error?.title ?? "Connect the Relic CLI",
                message: error?.message ?? "Choose the trusted relic executable. Relic Desktop runs only that file, directly, with no shell.",
                tint: error == nil ? .secondary : .orange,
                primary: ("Open Settings", "↩", { environment.showSettings() })
            )
        case .locked(let error):
            StateMessageView(
                symbol: "lock.fill",
                title: error?.title ?? "Credential list locked",
                message: error?.message ?? (environment.settings.requireAuthentication
                    ? "Unlock with Touch ID or your login password. Unlocking loads names, not values."
                    : "Unlocking loads names from the Relic CLI, not values."),
                tint: error == nil ? .secondary : .orange,
                primary: ("Unlock", "↩", { unlock() })
            )
        case .authenticating:
            LoadingView(shape: .atom, label: "Waiting for authentication…")
        case .loading:
            LoadingView(shape: .lock, label: "Loading vault…")
        case .failed(let error):
            if let step = sessionStep(for: error) {
                StateMessageView(
                    symbol: "exclamationmark.triangle",
                    title: error.title,
                    message: step,
                    tint: .orange,
                    primary: ("Open Main Window", "↩", { openMainWindow() }),
                    secondary: ("Try Again", { reload() })
                )
            } else {
                StateMessageView(
                    symbol: "exclamationmark.triangle",
                    title: error.title,
                    message: error.message,
                    tint: .orange,
                    primary: ("Try Again", "⌘R", { reload() }),
                    secondary: ("Settings", { environment.showSettings() })
                )
            }
        case .ready where store.items.isEmpty:
            StateMessageView(
                symbol: "tray",
                title: "Your private vault is empty",
                message: "Add an API key, a login, a file or a note. Values go straight to the Relic CLI over stdin.",
                primary: ("New Credential", "⌘N", { mode = .add(prefillName: "") })
            )
        case .ready where reviewOnly && results.isEmpty:
            StateMessageView(
                symbol: "calendar.badge.checkmark",
                title: "No matches to review",
                message: "Review shows expired items, credentials due in the next 30 days and unreadable certificates. Items without an expiration date aren’t counted.",
                tint: .secondary,
                primary: ("Show All Credentials", "↩", clearFilters)
            )
        case .ready where results.isEmpty:
            StateMessageView(
                symbol: "magnifyingglass",
                title: query.isEmpty ? "No \(kindFilter.title.lowercased()) items" : "No matches for “\(query)”",
                message: "Try another search or kind filter, or create a new credential.",
                primary: ("New Credential", "⌘N", { mode = .add(prefillName: query) })
            )
        case .ready:
            itemList(results: results, selected: selected, now: now)
        }
    }

    private func itemList(results: [VaultItem], selected: VaultItem?, now: Date) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(results) { item in
                        ItemRow(item: item, isSelected: item.id == selected?.id, now: now)
                            .id(item.id)
                            .onTapGesture(count: 2) { copyReference(item) }
                            .onTapGesture { select(item) }
                            .accessibilityAction { copyReference(item) }
                            .accessibilityAction(named: "Copy Reference") { copyReference(item) }
                            .contextMenu {
                                Button("Copy Reference") { copyReference(item) }
                            }
                    }
                }
                .padding(6)
            }
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(RelicTheme.groupBackground(for: colorScheme))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(RelicTheme.groupBorder(for: colorScheme), lineWidth: 1)
            )
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .accessibilityLabel("Credentials, \(results.count) \(results.count == 1 ? "item" : "items")")
            .onChange(of: selectionID) { _, id in
                guard let id else { return }
                if reduceMotion {
                    proxy.scrollTo(id)
                } else {
                    withAnimation(.easeOut(duration: 0.12)) { proxy.scrollTo(id) }
                }
            }
        }
    }

    // MARK: Footer

    private func footer(results: [VaultItem], selected: VaultItem?) -> some View {
        HStack(spacing: 12) {
            Group {
                if let toast {
                    Label(toast, systemImage: "checkmark.circle.fill")
                        .foregroundStyle(RelicTheme.success(for: colorScheme))
                        .lineLimit(1)
                } else {
                    Text(statusText(results: results)).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .font(RelicTheme.metaFont)
            Spacer(minLength: 8)
            ForEach(hints(selected: selected), id: \.keys) { hint in
                ShortcutHint(keys: hint.keys, label: hint.label)
            }
            moreMenu
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var moreMenu: some View {
        Menu {
            Button("Open Relic  ⌘O") { openMainWindow() }
            Divider()
            Button("New Credential  ⌘N") { startAdd() }.disabled(!store.isUnlocked)
            Button("Reload  ⌘R") { reload() }.disabled(!store.isUnlocked)
            if store.isUnlocked {
                Button("Lock  ⌘L") { store.lock() }
            } else {
                Button("Unlock  ↩") { unlock() }.disabled(!store.isConfigured)
            }
            Divider()
            Button("Settings…  ⌘,") { environment.showSettings() }
            Divider()
            Button("Quit Relic  ⌘Q") { NSApp.terminate(nil) }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .accessibilityLabel("More actions")
    }

    private func statusText(results: [VaultItem]) -> String {
        switch store.phase {
        case .ready:
            let count = store.items.count
            let shown = results.count == count ? "\(count) \(count == 1 ? "item" : "items")" : "\(results.count) of \(count)"
            if let refreshed = store.lastRefreshed {
                return "\(shown) · refreshed \(refreshed.formatted(date: .omitted, time: .shortened))"
            }
            return shown
        case .locked: return "Locked"
        case .needsSetup: return "Not configured"
        case .authenticating, .loading: return "Working…"
        case .failed: return "Error"
        }
    }

    /// Only the next likely keys. The menu beside them lists every shortcut.
    private func hints(selected: VaultItem?) -> [(keys: String, label: String)] {
        switch mode {
        case .add: return (canGenerate ? [("⌘G", "Generate")] : []) + [("⌘↩", "Save"), ("esc", "Cancel")]
        case .search: break
        }
        switch store.phase {
        case .ready where selected != nil:
            return [("↩", "Copy Ref"), ("⌘N", "New")]
        case .ready: return [("⌘N", "New")]
        case .failed(let error) where sessionStep(for: error) != nil: return [("↩", "Main Window"), ("⌘R", "Reload")]
        case .failed: return [("⌘R", "Reload")]
        case .locked: return [("↩", "Unlock")]
        case .needsSetup: return [("↩", "Settings")]
        case .authenticating, .loading: return [("⌘L", "Lock")]
        }
    }

    // MARK: Keyboard

    private func handleKey(_ event: NSEvent, results: [VaultItem], selected: VaultItem?) -> Bool {
        store.noteActivity()
        let flags = Key.modifiers(event)
        let character = event.charactersIgnoringModifiers?.lowercased() ?? ""

        if flags == .command {
            switch character {
            case "q": NSApp.terminate(nil); return true
            case "l": store.lock(); return true
            case ",": environment.showSettings(); return true
            case "o": openMainWindow(); return true
            default: break
            }
        }
        guard mode == .search else {
            return Key.handleEditing(event)
        }

        if flags.isEmpty || flags == .shift {
            switch event.keyCode {
            case Key.downArrow: move(1, in: results, from: selected); return true
            case Key.upArrow: move(-1, in: results, from: selected); return true
            case Key.escape: return escape()
            default:
                if Key.isReturn(event) { primaryAction(results: results, selected: selected); return true }
            }
        }
        if flags == .command {
            switch character {
            case "n": startAdd(); return true
            case "r": reload(); return true
            case "5":
                guard store.phase == .ready, store.items.contains(where: { $0.expiry != nil }) else { return true }
                reviewOnly.toggle()
                return true
            case "1", "2", "3", "4":
                guard store.phase == .ready, let index = Int(character) else { return true }
                kindFilter = KindFilter.allCases[index - 1]
                return true
            default: break
            }
        }
        if flags == [.command, .shift], character == "c", let selected {
            copyReference(selected)
            return true
        }
        return Key.handleEditing(event)
    }

    private func escape() -> Bool {
        if !query.isEmpty {
            query = ""
            return true
        }
        if reviewOnly {
            reviewOnly = false
            return true
        }
        if kindFilter != .all {
            kindFilter = .all
            return true
        }
        if case .panel(let close) = presentation {
            close()
            return true
        }
        return false
    }

    private func primaryAction(results: [VaultItem], selected: VaultItem?) {
        switch store.phase {
        case .needsSetup: environment.showSettings()
        case .locked: unlock()
        case .failed(let error) where sessionStep(for: error) != nil: openMainWindow()
        case .failed: reload()
        case .ready:
            if let selected {
                copyReference(selected)
            } else if reviewOnly, !store.items.isEmpty {
                clearFilters()
            } else {
                mode = .add(prefillName: query)
            }
        case .authenticating, .loading: break
        }
    }

    private func move(_ delta: Int, in results: [VaultItem], from selected: VaultItem?) {
        guard !results.isEmpty else { return }
        let current = selected.flatMap { item in results.firstIndex { $0.id == item.id } } ?? 0
        let next = min(max(current + delta, 0), results.count - 1)
        selectionID = results[next].id
    }

    // MARK: Actions

    private func clearFilters() {
        query = ""
        kindFilter = .all
        reviewOnly = false
        selectionID = nil
    }

    private func select(_ item: VaultItem) {
        store.noteActivity()
        selectionID = item.id
    }

    private func openMainWindow() {
        if case .panel(let close) = presentation { close() }
        environment.showMainWindow()
    }

    /// Where to go when the CLI has no session that works and the trusted CLI can get one for the app.
    /// The main window has the sign-in, the master password's field and the form for a first one. The
    /// palette has none of them, and the CLI's own sentence would send the person to Terminal.
    private func sessionStep(for error: VaultError) -> String? {
        switch error {
        case .signedOut where store.canOffer(.signIn):
            "Sign in from the main window."
        case .cliLocked where store.canOffer(.unlock), .passwordIncorrect where store.canOffer(.unlock):
            "Enter your master password in the main window."
        case .noKeys where store.canOffer(.createPassword):
            "Create your master password in the main window."
        default:
            nil
        }
    }

    private func startAdd() {
        guard store.isUnlocked else {
            unlock()
            return
        }
        mode = .add(prefillName: "")
    }

    private func unlock() {
        Task { await store.unlock() }
    }

    private func reload() {
        guard store.isUnlocked else {
            unlock()
            return
        }
        Task { await store.reload() }
    }

    private func copyReference(_ item: VaultItem) {
        store.noteActivity()
        selectionID = item.id
        Pasteboard.copyReference(item.id)
        showToast("Copied reference for “\(item.name)”")
    }

    private func returnToSearch() {
        mode = .search
        searchFocused = true
    }

    private func showToast(_ message: String) {
        toast = message
        Announcer.announce(message)
        toastTask?.cancel()
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.5))
            guard !Task.isCancelled else { return }
            toast = nil
        }
    }

    private func announce(_ phase: VaultStore.Phase) {
        let message: String? = switch phase {
        case .locked(let error): error.map { "\($0.title). \($0.message)" } ?? "Locked"
        case .loading: "Loading vault"
        case .ready: store.items.isEmpty ? "Vault is empty" : "\(store.items.count) credentials loaded"
        case .failed(let error): "\(error.title). \(sessionStep(for: error) ?? error.message)"
        case .needsSetup(let error): error.map { "\($0.title). \($0.message)" }
        case .authenticating: nil
        }
        if let message { Announcer.announce(message) }
    }
}
