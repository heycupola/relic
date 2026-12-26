import AppKit
import SwiftUI

/// A change that didn't happen, or a result to check, over the page until it is closed.
struct NoticeView: View {
    let notice: Notice
    let onClose: @MainActor () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            HStack(alignment: .top, spacing: 8) {
                symbol
                text
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let link = notice.link {
                Button("Open Dashboard") { NSWorkspace.shared.open(link) }
                    .controlSize(.small)
                    .fixedSize()
            }
            closeButton
                .frame(maxHeight: .infinity, alignment: .top)
        }
        .padding(10)
        .fixedSize(horizontal: false, vertical: true)
        .background(.regularMaterial, in: shape)
        .overlay(shape.strokeBorder(.separator, lineWidth: 0.5))
        .shadow(color: Color.black.opacity(0.18), radius: 20, y: 6)
        .frame(maxWidth: 520)
        .padding(.horizontal, 20)
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
    }

    private var symbol: some View {
        Image(systemName: notice.style == .warning ? "exclamationmark.triangle" : "exclamationmark.circle.fill")
            .font(.system(size: 14))
            .foregroundStyle(
                notice.style == .warning ? RelicTheme.warning(for: colorScheme) : RelicTheme.error(for: colorScheme)
            )
            .accessibilityHidden(true)
    }

    private var text: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(notice.title)
                .font(.system(size: 12, weight: .semibold))
                .lineLimit(1)
                .truncationMode(.middle)
            Text(notice.message)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
                // The three lines can cut a long sentence of the CLI.
                .help(notice.message)
        }
        .accessibilityElement(children: .combine)
    }

    private var closeButton: some View {
        Button(action: onClose) {
            Image(systemName: "xmark")
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(.secondary)
                .frame(width: 18, height: 18)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Close")
        .accessibilityLabel("Close")
    }
}
