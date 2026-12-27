import SwiftUI

/// Two bars in the place of a row with two lines, while its list loads.
struct SkeletonRow: View {
    let upper: CGFloat
    let lower: CGFloat
    /// What VoiceOver says. The first row of a group says it for all of them.
    var label: String?

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            bar(width: upper, height: 9)
                .frame(height: 16)
            bar(width: lower, height: 8)
                .frame(height: 15)
        }
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label == nil)
    }

    private func bar(width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}
