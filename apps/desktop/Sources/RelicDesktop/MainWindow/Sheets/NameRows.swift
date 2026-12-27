import SwiftUI

/// A name in a list of names, such as one that an import writes or keeps, or one that an environment lacks.
struct NameRow: View {
    let name: String
    /// What sets the row apart, at its trailing edge, such as "replaced" or a folder. Nil when nothing does.
    let word: String?

    var body: some View {
        HStack(spacing: 8) {
            Text(verbatim: name)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let word {
                // The stack asks this one first and offers it half of the row, so a short word is never cut and
                // a long folder name leaves room for the key.
                Text(verbatim: word)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .truncationMode(.middle)
            }
        }
        .lineLimit(1)
        .help([name, word].compactMap { $0 }.joined(separator: "\n"))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: word.map { "\(name), \($0)" } ?? name))
    }
}

/// A bar in the place of a name while the list loads.
struct NameSkeletonRow: View {
    let width: CGFloat
    /// What VoiceOver says. The first row says it for all of them.
    var label: String?

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: 9)
            .frame(maxWidth: .infinity, minHeight: 16, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label ?? "")
            .accessibilityHidden(label == nil)
    }
}
