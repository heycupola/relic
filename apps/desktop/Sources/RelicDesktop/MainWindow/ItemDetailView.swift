import RelicDesktopCore
import SwiftUI

/// Everything the app knows about one item: its reference and dates from the list, then the
/// links and field names that load after it is selected. Never a value.
struct ItemDetailView: View {
    let item: VaultItem
    /// Nil until the links and field names were asked for.
    let state: VaultStore.DetailState?
    let now: Date
    let onCopyReference: @MainActor () -> Void
    let onRetry: @MainActor () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Form {
            Section {
                referenceRow
                expiryRow
                LabeledContent("Modified") {
                    Text(VaultFormat.modified(item.updatedAt))
                        .foregroundStyle(.secondary)
                }
            } header: {
                DetailHeader(
                    symbol: item.symbolName, title: item.name, subtitle: item.kindDisplayName,
                    spokenText: "\(item.name), \(item.kindDisplayName)"
                )
            } footer: {
                // A footer and not a row, so the box is the error's own colour from edge to edge.
                if case .failed(let error)? = state {
                    FailureBox(title: error.title, message: "Links and fields didn’t load.", onRetry: onRetry)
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
                Button("Copy", action: onCopyReference)
                    .controlSize(.small)
                    .fixedSize()
                    .accessibilityLabel("Copy Reference")
            }
        }
    }

    @ViewBuilder
    private var expiryRow: some View {
        if let expiry = ExpiryText(item.expiry, at: now) {
            LabeledContent(expiry.label) {
                HStack(spacing: 5) {
                    if let symbol = expiry.symbol {
                        Image(systemName: symbol)
                    }
                    Text(expiry.value)
                }
                .foregroundStyle(expiry.tone.color(for: colorScheme))
                .modifier(OptionalHelp(text: expiry.tooltip))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: expiry.spokenRow))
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
                    ItemLinkRow(link: link)
                }
            } header: {
                Text("Links")
            } footer: {
                linksFooter
            }
        }
        // The expiry row shows this field's date.
        let names = detail.fields.filter { $0 != "expires_at" }
        if !names.isEmpty {
            Section {
                LabeledContent("Fields") {
                    Text(names.joined(separator: ", "))
                        .font(RelicTheme.monoDataFont)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.trailing)
                        .fixedSize(horizontal: false, vertical: true)
                }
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
            LabeledContent("Fields") {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(RelicTheme.skeleton(for: colorScheme))
                    .frame(width: 112, height: 9)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading links and fields")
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
