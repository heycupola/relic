import RelicDesktopCore
import SwiftUI

/// The third column: the selected item, or the reason there is none. The Lock button and the
/// search field belong to the column and not to the item, so both are there with nothing selected.
struct VaultDetailColumn: View {
    let environment: AppEnvironment
    /// Return in the search field.
    let onSearchSubmit: () -> Void

    var body: some View {
        @Bindable var browser = environment.browser
        let isLoading = environment.store.phase == .loading
        // Relative texts go stale. A new minute draws them again without another vault read.
        TimelineView(.everyMinute) { context in
            content(now: context.date)
        }
        .frame(minWidth: 340, maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .bottom) {
            ToastView(message: browser.toast)
        }
        .searchable(text: $browser.query, placement: .toolbar)
        .onSubmit(of: .search, onSearchSubmit)
        .disabled(isLoading)
        // After `disabled`, so that Lock works while the vault loads.
        .toolbar {
            // Pushes the button to the trailing edge of this column's part of the toolbar.
            ToolbarItem {
                Spacer()
            }
            ToolbarItem {
                Button {
                    environment.lock()
                } label: {
                    Label("Lock", systemImage: "lock")
                }
                .help("Lock")
            }
        }
    }

    @ViewBuilder
    private func content(now: Date) -> some View {
        if environment.store.phase == .loading {
            DotSpinner(shape: .lock, size: 32, label: "Loading vault")
                .foregroundStyle(.secondary)
        } else if let item = environment.browser.selectedItem(at: now) {
            detail(of: item, now: now)
        } else if listHasRows(at: now) {
            Text("No item selected")
                .font(RelicTheme.placeholderFont)
                .foregroundStyle(.tertiary)
        } else {
            // The list column says why it is empty.
            Color.clear
        }
    }

    private func detail(of item: VaultItem, now: Date) -> some View {
        let store = environment.store
        let browser = environment.browser
        let id = item.id
        return ItemDetailView(
            item: item,
            state: store.details[id],
            now: now,
            onCopyReference: { browser.copyReference(of: item) },
            onRetry: { Task { await store.loadDetail(for: id) } }
        )
        // Another item starts at the top, not where the last one was scrolled to.
        .id(id)
        .task(id: DetailKey(id: id, revision: item.revision)) {
            // The arrow keys pass over rows. Only a row that stays selected asks the CLI.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await store.loadDetail(for: id)
        }
    }

    private func listHasRows(at now: Date) -> Bool {
        let browser = environment.browser
        return !VaultBrowser.items(
            in: environment.store.items, of: browser.section, matching: browser.query, sortedBy: browser.sort, now: now
        ).isEmpty
    }
}

/// What the links and fields on screen belong to. A new revision of the same item loads again.
private struct DetailKey: Equatable {
    let id: VaultItem.ID
    let revision: Int
}

/// The result of an action, over the page, so nothing under it moves.
private struct ToastView: View {
    let message: String?
    /// The last message, so the text is still there while the toast fades out.
    @State private var lastMessage = ""
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let isShown = message != nil
        HStack(spacing: 7) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 16))
                .foregroundStyle(RelicTheme.success(for: colorScheme))
            Text(message ?? lastMessage)
                .font(RelicTheme.labelFont)
                .lineLimit(1)
        }
        .padding(.leading, 10)
        .padding(.trailing, 13)
        .frame(height: 32)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(.separator, lineWidth: 0.5))
        .shadow(color: Color.black.opacity(0.18), radius: 20, y: 6)
        // The text is in place before the fade starts, so the capsule doesn't grow while it shows.
        .animation(nil, value: message)
        .padding(.bottom, 20)
        .opacity(isShown ? 1 : 0)
        // A second copy changes nothing here, so it doesn't animate again.
        .animation(.easeOut(duration: isShown ? 0.15 : 0.2), value: isShown)
        .allowsHitTesting(false)
        // `showToast` already says the message to VoiceOver.
        .accessibilityHidden(true)
        .onChange(of: message) { _, newMessage in
            if let newMessage { lastMessage = newMessage }
        }
    }
}
