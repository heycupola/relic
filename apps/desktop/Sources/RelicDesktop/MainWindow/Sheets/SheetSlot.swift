import SwiftUI

/// What stands in the three lines over a sheet's buttons: what the change does, what it breaks,
/// why it failed, or what it costs.
struct SheetSlot: Equatable {
    enum Style {
        case note
        case warning
        case error
        /// A price in the CLI's words. It is read before "Confirm" is pressed, so it isn't dimmed.
        case price
    }

    let style: Style
    let text: AttributedString

    static func note(_ text: String) -> SheetSlot {
        SheetSlot(style: .note, text: AttributedString(text))
    }

    static func warning(_ text: String) -> SheetSlot {
        SheetSlot(style: .warning, text: AttributedString(text))
    }

    /// A sentence of the CLI can name a command between backticks.
    static func error(_ text: String) -> SheetSlot {
        SheetSlot(style: .error, text: InlineCode.attributed(text))
    }

    static func price(_ text: String) -> SheetSlot {
        SheetSlot(style: .price, text: AttributedString(text))
    }

    /// A run of a warning that is a command or a name, in the monospaced font.
    static func code(_ text: String) -> AttributedString {
        var run = AttributedString(text)
        run.swiftUI.font = RelicTheme.monoDataFont
        return run
    }

    /// For VoiceOver, which sees neither the symbol nor the colour.
    var spokenText: String {
        let sentence = String(text.characters)
        switch style {
        case .note, .price: return sentence
        case .warning: return "Warning: \(sentence)"
        case .error: return "Error: \(sentence)"
        }
    }
}

/// The slot's three lines. They are there whatever the slot holds, also when it holds nothing.
struct SheetSlotView: View {
    let slot: SheetSlot?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Text(verbatim: " ")
            .font(RelicTheme.metaFont)
            .lineLimit(3, reservesSpace: true)
            .hidden()
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topLeading) {
                if let slot {
                    content(slot)
                }
            }
            .onChange(of: slot) { _, slot in
                if let slot { Announcer.announce(slot.spokenText) }
            }
    }

    private func content(_ slot: SheetSlot) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let symbol = symbol(of: slot.style) {
                Image(systemName: symbol)
                    .font(.system(size: 13))
            }
            Text(slot.text)
                .font(RelicTheme.metaFont)
                .lineLimit(3)
        }
        .foregroundStyle(color(of: slot.style))
        .frame(maxWidth: .infinity, alignment: .leading)
        // Three lines can cut a long sentence of the CLI.
        .help(String(slot.text.characters))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: slot.spokenText))
    }

    private func symbol(of style: SheetSlot.Style) -> String? {
        switch style {
        case .note, .price: nil
        case .warning: "exclamationmark.triangle"
        case .error: "exclamationmark.circle.fill"
        }
    }

    private func color(of style: SheetSlot.Style) -> Color {
        switch style {
        case .note: Color.secondary
        case .price: Color.primary
        case .warning: RelicTheme.warning(for: colorScheme)
        case .error: RelicTheme.error(for: colorScheme)
        }
    }
}
