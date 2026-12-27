import SwiftUI

/// What stands in the two lines under the full-window stack's controls: why a step failed, or
/// what the person has to know before they try.
struct StackLine {
    enum Style {
        case failure
        case note
    }

    let style: Style
    let text: String

    static func failure(_ text: String) -> StackLine {
        StackLine(style: .failure, text: text)
    }

    static func note(_ text: String) -> StackLine {
        StackLine(style: .note, text: text)
    }
}

/// The controls of the full-window stack with the line under them. Every state of the stack
/// uses it, so the controls stand at one height and the line at one place whatever they are: a
/// button, dots, or a row with a field.
///
/// The line doesn't announce itself: a note is no failure, and a failure can be there when its
/// state appears. Whoever sets a failure announces it.
struct StackControls<Controls: View>: View {
    private static var width: CGFloat { 440 }

    let line: StackLine?
    /// A row fills the width, and its line starts where the row starts. A button stands in the
    /// middle, and so does its line.
    var isRow = false
    @ViewBuilder let controls: () -> Controls

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(spacing: 8) {
            // As high as the dots of a wait. A large control is 28 points high and stands in the middle.
            controls()
                .controlSize(.large)
                .frame(width: Self.width, height: 30)
            // Two lines are always there, like the message above the controls.
            Text(verbatim: " ")
                .font(RelicTheme.metaFont)
                .lineLimit(2, reservesSpace: true)
                .hidden()
                .frame(width: Self.width)
                .overlay(alignment: isRow ? .topLeading : .top) {
                    if let line {
                        text(of: line)
                    }
                }
        }
    }

    private func text(of line: StackLine) -> some View {
        let sentence = InlineCode.attributed(line.text)
        return Text(sentence)
            .font(RelicTheme.metaFont)
            .foregroundStyle(line.style == .failure ? RelicTheme.error(for: colorScheme) : Color.secondary)
            .multilineTextAlignment(isRow ? .leading : .center)
            .lineLimit(2)
            // Two lines can cut a long sentence of the CLI.
            .help(String(sentence.characters))
    }
}

/// The stack's prominent button, which Return presses.
struct StackButton: View {
    let title: String
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .frame(minWidth: RelicTheme.largeButtonLabelWidth(110))
        }
        .buttonStyle(.borderedProminent)
        .tint(RelicTheme.electric)
        .keyboardShortcut(.defaultAction)
    }
}
