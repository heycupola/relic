import RelicDesktopCore
import SwiftUI

/// One item in the main window's list. A normal item says its name and nothing else, so words
/// under a name mean that the item needs attention.
struct VaultItemRow: View {
    /// The list adds its own padding around this, up to the row height that it sets.
    static let contentHeight: CGFloat = 36

    let item: VaultItem
    let now: Date
    /// The list is sorted by date, so a row without a status says the date it is sorted by.
    let showsModified: Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.backgroundProminence) private var backgroundProminence

    var body: some View {
        let expiry = ExpiryText(item.expiry, at: now)
        // Coloured text is unreadable on the accent colour of a focused selection.
        let onAccent = backgroundProminence == .increased
        HStack(spacing: 10) {
            Image(systemName: item.symbolName)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(onAccent ? Color.white : RelicTheme.glyphForeground(for: colorScheme))
                .frame(width: 28, height: 28)
                .background(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(onAccent ? Color.white.opacity(0.2) : RelicTheme.glyphBackground(for: colorScheme))
                )
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(onAccent ? Color.white : Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                secondLine(expiry, onAccent: onAccent)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(height: Self.contentHeight)
        .help(item.name)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenText(expiry))
    }

    @ViewBuilder
    private func secondLine(_ expiry: ExpiryText?, onAccent: Bool) -> some View {
        if let expiry, let text = expiry.rowText {
            HStack(spacing: 4) {
                if let symbol = expiry.symbol {
                    Image(systemName: symbol)
                }
                Text(text)
                    .lineLimit(1)
            }
            .font(RelicTheme.metaFont)
            .foregroundStyle(onAccent ? Color.white.opacity(0.82) : expiry.tone.color(for: colorScheme))
        } else if showsModified {
            Text(VaultFormat.modified(item.updatedAt))
                .font(RelicTheme.metaFont)
                .foregroundStyle(onAccent ? Color.white.opacity(0.82) : Color.secondary)
                .lineLimit(1)
        }
    }

    private func spokenText(_ expiry: ExpiryText?) -> String {
        var parts = [item.name, item.kindDisplayName]
        if let status = expiry?.spokenStatus { parts.append(status) }
        return parts.joined(separator: ", ")
    }
}

extension ExpiryText.Tone {
    func color(for scheme: ColorScheme) -> Color {
        switch self {
        case .error: RelicTheme.error(for: scheme)
        case .warning: RelicTheme.warning(for: scheme)
        case .quiet: Color.secondary
        }
    }
}

/// A row that holds the place of an item while the vault loads.
struct VaultItemSkeletonRow: View {
    static let widths: [CGFloat] = [118, 84, 132, 58, 102, 74, 126]

    let width: CGFloat
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(RelicTheme.skeleton(for: colorScheme))
                .frame(width: 28, height: 28)
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(RelicTheme.skeleton(for: colorScheme))
                .frame(width: width, height: 9)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: VaultItemRow.contentHeight)
    }
}
