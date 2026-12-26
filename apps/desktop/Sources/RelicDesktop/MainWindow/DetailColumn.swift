import RelicDesktopCore
import SwiftUI

/// The third column: what is selected in the list column, or the reason there is nothing. The
/// Lock button and the search field belong to the column, so both are there with nothing selected.
/// Results and failures of actions show over it, so nothing under them moves.
struct DetailColumn: View {
    let environment: AppEnvironment
    /// Return in the search field.
    let onSearchSubmit: () -> Void

    var body: some View {
        // Relative texts go stale. A new minute draws them again without another read.
        TimelineView(.everyMinute) { context in
            content(now: context.date)
        }
        .frame(minWidth: 340, maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .bottom) {
            results
        }
        // The page keeps working while the search field has nothing to search in.
        .environment(\.isEnabled, true)
        .searchable(text: query, placement: .toolbar)
        .onSubmit(of: .search, onSearchSubmit)
        .disabled(!environment.canSearch)
        // After `disabled`, so that Lock works while a list loads.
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

    private var query: Binding<String> {
        Binding(
            get: { environment.searchText },
            set: { environment.searchText = $0 }
        )
    }

    /// A toast that comes while a notice is up stands over it, so neither covers the other.
    private var results: some View {
        let feedback = environment.feedback
        return VStack(spacing: 8) {
            ToastView(message: feedback.toast)
            if let notice = feedback.notice {
                NoticeView(notice: notice) { feedback.closeNotice() }
                    .transition(.opacity)
            }
        }
        .padding(.bottom, 20)
        .animation(.easeOut(duration: 0.15), value: feedback.notice)
    }

    // MARK: Content

    @ViewBuilder
    private func content(now: Date) -> some View {
        switch environment.navigation.front {
        case .vault:
            vaultContent(now: now)
        case .pending:
            loadingSecrets
        case .projectsFailed:
            // The list column says what failed.
            Color.clear
        case .project(let project):
            ProjectPage(environment: environment, project: project, now: now)
        case .secrets(let project, let listed, let folder):
            secretsContent(project: project, listed: listed, folder: folder, now: now)
        }
    }

    private var loadingSecrets: some View {
        DotSpinner(shape: .bits, size: 32, label: "Loading secrets")
            .foregroundStyle(.secondary)
    }

    private func placeholder(_ text: String) -> some View {
        Text(text)
            .font(RelicTheme.placeholderFont)
            .foregroundStyle(.tertiary)
    }

    // MARK: A secret

    @ViewBuilder
    private func secretsContent(project: Project, listed: ProjectEnvironment, folder: ProjectFolder?,
                                now: Date) -> some View {
        let secrets = environment.secrets
        switch secrets.phase(of: listed.id) {
        case .loading:
            loadingSecrets
        case .failed:
            Color.clear
        case .ready:
            if let secret = secrets.selectedSecret(of: listed, folder: folder) {
                let context = SecretContext(project: project, environment: listed, secret: secret)
                SecretDetailView(environment: environment, context: context, now: now)
                    // Another secret starts at the top, not where the last one was scrolled to.
                    .id(context.ref)
            } else if secrets.groups(of: listed, folder: folder).isEmpty {
                // The list column says why it is empty.
                Color.clear
            } else {
                placeholder("No secret selected")
            }
        }
    }

    // MARK: A vault item

    @ViewBuilder
    private func vaultContent(now: Date) -> some View {
        if environment.store.phase == .loading {
            DotSpinner(shape: .lock, size: 32, label: "Loading vault")
                .foregroundStyle(.secondary)
        } else if let item = environment.browser.selectedItem(at: now) {
            detail(of: item, now: now)
        } else if listHasRows(at: now) {
            placeholder("No item selected")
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
