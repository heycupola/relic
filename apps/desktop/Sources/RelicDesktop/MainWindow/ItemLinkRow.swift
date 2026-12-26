import RelicDesktopCore
import SwiftUI

/// One project environment that receives a field of the item as an environment variable.
struct ItemLinkRow: View {
    /// The same in the loading row, so a link takes the place of its bars without moving anything.
    static let firstLineHeight: CGFloat = 16
    private static let projectFont = Font.system(size: 11.5, weight: .regular, design: .monospaced)

    let link: VaultLink

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                // The variable name gives way. The field and "override" are never cut.
                HStack(spacing: 6) {
                    Text(link.variable)
                        .font(RelicTheme.monoDataFont.weight(.medium))
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(verbatim: "← \(link.field)")
                        .font(RelicTheme.monoDataFont)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .fixedSize()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if link.overridesExisting {
                    Text("override")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(.quaternary))
                        .fixedSize()
                        .help("Replaces a project secret of the same name.")
                }
            }
            .frame(height: Self.firstLineHeight)
            HStack(spacing: 0) {
                Text(place)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(project)
                    .lineLimit(1)
                    .fixedSize()
            }
            .font(RelicTheme.metaFont)
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText))
    }

    private var place: String {
        if let profile = link.profile { return "\(link.environment) (profile \(profile))" }
        if let folder = link.folder { return "\(link.environment)/\(folder)" }
        return link.environment
    }

    /// The CLI's JSON has a project's id and not its name. Eight characters tell two projects apart.
    private var projectStart: String {
        String(link.projectId.prefix(8))
    }

    private var project: AttributedString {
        var text = AttributedString(" · project ")
        var id = AttributedString(link.projectId.count > 8 ? projectStart + "…" : projectStart)
        id.swiftUI.font = Self.projectFont
        text.append(id)
        return text
    }

    private var spokenText: String {
        var text = "\(link.variable), from field \(link.field), \(place), project \(projectStart)"
        if link.overridesExisting { text += ", replaces a project secret of the same name" }
        return text
    }
}

/// Two bars in the place of a link while the item's links load.
struct ItemLinkSkeletonRow: View {
    private static let firstWidths: [CGFloat] = [150, 104, 126]
    private static let secondWidths: [CGFloat] = [188, 204, 160]

    let index: Int
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            bar(width: Self.firstWidths[index % 3], height: 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: ItemLinkRow.firstLineHeight)
            // A space in the font of a link's second line gives this line the same height.
            Text(verbatim: " ")
                .font(RelicTheme.metaFont)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .leading) {
                    bar(width: Self.secondWidths[index % 3], height: 8)
                }
        }
    }

    private func bar(width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}

/// What the detail pane shows in place of links and fields that didn't load.
struct ItemDetailFailure: View {
    let error: VaultError
    let onRetry: @MainActor () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let tint = RelicTheme.error(for: colorScheme)
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 13))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(error.title)
                    .font(.system(size: 12, weight: .semibold))
                Text("Links and fields didn’t load.")
                    .font(RelicTheme.metaFont)
            }
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button("Try Again", action: onRetry)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(RelicTheme.errorBackground(for: colorScheme))
        )
        // With the form's own space above a footer, about 20 points under the first group.
        .padding(.top, 12)
    }
}
