import SwiftUI

/// Two bars in the place of a row with two lines, while its list loads.
struct SkeletonRow: View {
    let upper: CGFloat
    let lower: CGFloat
    /// What VoiceOver says. The first row of a group says it for all of them.
    var label: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            SkeletonBar(width: upper, height: 9)
                .frame(height: 16)
            SkeletonBar(width: lower, height: 8)
                .frame(height: 15)
        }
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label == nil)
    }
}

/// The place of a row with a name on the left and a value on the right.
struct SkeletonField: View {
    let name: CGFloat
    let value: CGFloat
    /// As in `SkeletonRow`.
    var label: String?

    var body: some View {
        HStack {
            SkeletonBar(width: name, height: 9)
            Spacer()
            SkeletonBar(width: value, height: 9)
        }
        .frame(minHeight: 34)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label == nil)
    }
}

private struct SkeletonBar: View {
    let width: CGFloat
    let height: CGFloat

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}
