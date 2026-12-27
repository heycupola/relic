import RelicDesktopCore
import SwiftUI

/// Everything about one vault item: its reference and dates from the list, then its links and
/// its fields, which load after it is selected. A field's value is here only while the person
/// has it shown.
struct ItemDetailView: View {
    let environment: AppEnvironment
    let item: VaultItem
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    private var store: VaultStore { environment.store }

    var body: some View {
        // Nil until the links and field names were asked for.
        let state = store.details[item.id]
        let commands = VaultItemCommands(environment: environment, item: item)
        Form {
            Section {
                referenceRow
                expiryRow(commands)
                LabeledContent("Modified") {
                    Text(VaultFormat.modified(item.updatedAt))
                        .foregroundStyle(.secondary)
                }
            } header: {
                DetailHeader(
                    symbol: item.symbolName, title: item.name, subtitle: item.kindDisplayName,
                    spokenText: "\(item.name), \(item.kindDisplayName)",
                    more: commands.moreMenu
                )
            } footer: {
                // A footer and not a row, so the box is the error's own colour from edge to edge.
                if case .failed(let error)? = state {
                    FailureBox(title: error.title, message: "Links and fields didn’t load.", onRetry: retry)
                        // With the form's own space above a footer, about 20 points under the first group.
                        .padding(.top, 12)
                }
            }
            switch state {
            case .loaded(let detail)?:
                loadedSections(detail)
            case .failed?:
                EmptyView()
            case .loading?, nil:
                loadingSections
            }
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
        // The search or a reload can take the page away while the row stays selected.
        .onDisappear { environment.actions.closeFields(of: item.id) }
    }

    private func retry() {
        let store = store, id = item.id
        Task { await store.loadDetail(for: id) }
    }

    // MARK: First group

    private var referenceRow: some View {
        LabeledContent("Reference") {
            HStack(spacing: 8) {
                Text(item.id)
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Button("Copy") {
                    environment.browser.copyReference(of: item)
                }
                .controlSize(.small)
                .fixedSize()
                .accessibilityLabel("Copy Reference")
            }
        }
    }

    @ViewBuilder
    private func expiryRow(_ commands: VaultItemCommands) -> some View {
        if let expiry = ExpiryText(item.expiry, at: now) {
            let change = commands.expiration("Change…")
            LabeledContent(expiry.label) {
                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        if let symbol = expiry.symbol {
                            Image(systemName: symbol)
                        }
                        Text(expiry.value)
                    }
                    .foregroundStyle(expiry.tone.color(for: colorScheme))
                    .modifier(OptionalHelp(text: expiry.tooltip))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: expiry.spokenValue))
                    if change.isAllowed {
                        Button(change.title, action: change.perform)
                            .controlSize(.small)
                            .fixedSize()
                            .disabled(!change.isEnabled)
                            .accessibilityLabel("Change Expiration")
                    }
                }
            }
        }
    }

    // MARK: Links and fields

    private var isExpired: Bool {
        item.expiry?.status(at: now) == .expired
    }

    @ViewBuilder
    private func loadedSections(_ detail: VaultItemDetail) -> some View {
        if !detail.links.isEmpty {
            Section {
                ForEach(detail.links) { link in
                    ItemLinkRow(environment: environment, itemID: item.id, link: link)
                }
            } header: {
                Text("Links")
            } footer: {
                linksFooter
            }
        }
        let box = ItemFieldsBox(
            detail: detail, state: environment.projects.values.state,
            needsTerminal: environment.actions.fieldsNeedTerminal
        )
        if !box.names.isEmpty {
            // One group of one height: a row for each field, then four lines for the value.
            Section {
                ForEach(box.names, id: \.self) { name in
                    ItemFieldRow(environment: environment, box: box, name: name)
                }
                ItemFieldWell(box: box)
            } header: {
                Text("Fields")
            }
        }
    }

    /// The list already says how many links there are, so their rows are there before they load.
    @ViewBuilder
    private var loadingSections: some View {
        let linkCount = min(item.linkCount, VaultDetailDecoder.maxLinks)
        if linkCount > 0 {
            Section {
                ForEach(0 ..< linkCount, id: \.self) { index in
                    ItemLinkSkeletonRow(index: index)
                        .accessibilityHidden(true)
                }
            } header: {
                Text("Links")
            } footer: {
                linksFooter
            }
        }
        Section {
            ItemFieldsSkeleton(rows: ItemFieldsSkeleton.rows(forKind: item.kindRawValue))
        } header: {
            Text("Fields")
        }
    }

    @ViewBuilder
    private var linksFooter: some View {
        if isExpired {
            Text("Not delivered to new runs while the item is expired.")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
