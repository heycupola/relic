import SwiftUI

/// The top of a detail page: a tile, the name, one line under it, and "More" when that menu holds
/// something. A page that lists things has the button that adds one in the same place. It is the
/// header of the form's first section, so the first group follows it.
struct DetailHeader: View {
    let symbol: String
    let title: String
    var titleFont = RelicTheme.titleFont
    var titleTracking = RelicTheme.titleTracking
    let subtitle: String
    /// For a line that can be cut, such as a secret's place. A line that always fits needs no tooltip.
    var subtitleHelp: String?
    /// The whole header in words, for VoiceOver.
    let spokenText: String
    var more: [[MenuEntry]] = []
    /// The page's one command, such as "Add…". Left out when the person may not use it at all.
    var trailing: MenuEntry?
    /// What VoiceOver calls that button, when its title is short for what it does: "Add Collaborator".
    var trailingSpoken: String?

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(RelicTheme.glyphForeground(for: colorScheme))
                    .frame(width: 40, height: 40)
                    .background { tile }
                texts
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spokenText))
            .accessibilityAddTraits(.isHeader)
            moreMenu
            trailingButton
        }
        .textCase(nil)
        // With the form's own space under a header, about 18 points to the group.
        .padding(.bottom, 10)
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title)
                .font(titleFont)
                .tracking(titleTracking)
                .foregroundStyle(Color.primary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .help(title)
            Text(subtitle)
                .font(RelicTheme.bodyFont)
                .foregroundStyle(Color.secondary)
                .lineLimit(2)
                .truncationMode(.middle)
                .fixedSize(horizontal: false, vertical: true)
                .modifier(OptionalHelp(text: subtitleHelp))
        }
    }

    @ViewBuilder
    private var tile: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        if colorScheme == .dark {
            shape.fill(RelicTheme.glyphRaisedBackground(for: colorScheme))
        } else {
            shape.fill(RelicTheme.glyphRaisedBackground(for: colorScheme))
                .shadow(color: Color.black.opacity(0.05), radius: 1.5, y: 1)
                .overlay(shape.strokeBorder(Color.black.opacity(0.07), lineWidth: 0.5))
        }
    }

    @ViewBuilder
    private var trailingButton: some View {
        if let trailing, trailing.isAllowed {
            Button(trailing.title, action: trailing.perform)
                .controlSize(.small)
                .fixedSize()
                .disabled(!trailing.isEnabled)
                .accessibilityLabel(Text(verbatim: trailingSpoken ?? trailing.title))
        }
    }

    /// With nothing to hold, the button is not there.
    @ViewBuilder
    private var moreMenu: some View {
        let entries = MenuEntries(more)
        if !entries.isEmpty {
            Menu {
                entries
            } label: {
                Label("More", systemImage: "ellipsis.circle")
            }
            .labelStyle(.iconOnly)
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .imageScale(.large)
            .fixedSize()
            .help("More")
        }
    }
}
