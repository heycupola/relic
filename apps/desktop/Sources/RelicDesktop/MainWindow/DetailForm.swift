import RelicDesktopCore
import SwiftUI

/// On macOS 15 and later a grouped form keeps its content at 600 points and centres it. This
/// does the same on macOS 14, where the groups would grow as wide as the column.
struct DetailContentWidth: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content
        } else {
            GeometryReader { proxy in
                content.contentMargins(
                    .horizontal,
                    proxy.size.width > 640 ? (proxy.size.width - 600) / 2 : nil,
                    for: .scrollContent
                )
            }
        }
    }
}

/// A tooltip only when there is something to say.
struct OptionalHelp: ViewModifier {
    let text: String?

    func body(content: Content) -> some View {
        if let text {
            content.help(text)
        } else {
            content
        }
    }
}

/// What a detail page shows in the place of a part that didn't load: what it was, why, and the
/// way to ask again. The box is the error's own colour from edge to edge: as a footer or a header
/// of the form it draws that itself, and as the one row of a group it colours the row.
struct FailureBox: View {
    let title: String
    let message: String
    /// True for a box that is a row of the form.
    var fillsRow = false
    let onRetry: @MainActor () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        if fillsRow {
            content
                .listRowBackground(RelicTheme.errorBackground(for: colorScheme))
        } else {
            content
                .textCase(nil)
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .fill(RelicTheme.errorBackground(for: colorScheme))
                )
        }
    }

    private var content: some View {
        let tint = RelicTheme.error(for: colorScheme)
        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 13))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                Text(message)
                    .font(RelicTheme.metaFont)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    // Three lines can cut a long sentence of the CLI.
                    .help(message)
            }
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button("Try Again", action: onRetry)
        }
    }
}

/// The row of a list that this CLI can't print. Asking again would change nothing, so it has no
/// "Try Again".
struct OutdatedCLIRow: View {
    var body: some View {
        let error = VaultError.unsupportedCLI
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: error.title)
                .font(RelicTheme.labelFont)
                .foregroundStyle(Color.primary)
            Text(verbatim: error.brief)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
