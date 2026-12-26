import RelicDesktopCore
import SwiftUI

/// One project environment that receives a field of the item as an environment variable, with
/// the button that takes the link away.
struct ItemLinkRow: View {
    /// The same in the loading row, so a link takes the place of its bars without moving anything.
    static let firstLineHeight: CGFloat = 16
    private static let projectFont = Font.system(size: 11.5, weight: .regular, design: .monospaced)

    let environment: AppEnvironment
    let itemID: VaultItem.ID
    let link: VaultLink

    var body: some View {
        HStack(spacing: 10) {
            texts
            unlinkButton
        }
    }

    private var texts: some View {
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
                    TagLabel(text: "override")
                        .help("Replaces a project secret of the same name.")
                }
            }
            .frame(height: Self.firstLineHeight)
            Text(secondLine)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText))
    }

    /// Acts at once: it deletes no value, and "Link to Environment…" brings the link back.
    private var unlinkButton: some View {
        let actions = environment.actions
        let isRunning = actions.vaultBusy == .unlinking(link, of: itemID)
        return Button {
            if !isRunning { actions.unlink(link, of: itemID) }
        } label: {
            BusyLabel(
                title: "Unlink", isBusy: isRunning, shape: .bits, size: 14, dotColor: .secondary,
                busyLabel: "Unlinking \(link.variable)"
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRunning && environment.store.isSaving)
        .accessibilityLabel(Text(verbatim: "Unlink \(link.variable)"))
    }

    private var place: String {
        if let profile = link.profile { return "\(link.environment) (profile \(profile))" }
        if let folder = link.folder { return "\(link.environment)/\(folder)" }
        return link.environment
    }

    /// The linked project's name, once the projects are loaded and while the project is there.
    private var projectName: String? {
        environment.projects.project(link.projectId)?.name.display
    }

    /// The CLI's JSON has a project's ID and not its name. Eight characters tell two projects apart.
    private var projectStart: String {
        String(link.projectId.prefix(8))
    }

    /// "shop-api · development/payments", or with the start of the project's ID after the place
    /// while nobody knows its name.
    private var secondLine: AttributedString {
        if let projectName { return AttributedString("\(projectName) · \(place)") }
        var text = AttributedString("\(place) · project ")
        var id = AttributedString(link.projectId.count > 8 ? projectStart + "…" : projectStart)
        id.swiftUI.font = Self.projectFont
        text.append(id)
        return text
    }

    private var spokenText: String {
        let project = projectName ?? "project \(projectStart)"
        var text = "\(link.variable), from field \(link.field), \(project), \(place)"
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
