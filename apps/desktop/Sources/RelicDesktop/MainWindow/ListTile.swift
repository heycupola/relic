import SwiftUI

/// The tile in front of a row's name in the vault's list and in a project's list.
struct ListTile: View {
    let symbol: String

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.backgroundProminence) private var backgroundProminence

    var body: some View {
        // Violet is unreadable on the accent colour of a focused selection.
        let onAccent = backgroundProminence == .increased
        Image(systemName: symbol)
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(onAccent ? Color.white : RelicTheme.glyphForeground(for: colorScheme))
            .frame(width: 28, height: 28)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(onAccent ? Color.white.opacity(0.2) : RelicTheme.glyphBackground(for: colorScheme))
            )
            .accessibilityHidden(true)
    }
}
