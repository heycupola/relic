import RelicDesktopCore
import SwiftUI

/// One secret in the list. A normal secret says its key and nothing else, so words under a key
/// mean that the secret needs attention.
struct SecretRow: View {
    /// The list adds its own padding around these, up to 30 and 46 points.
    static let lineHeight: CGFloat = 22
    static let twoLineHeight: CGFloat = 38

    let secret: ProjectSecret
    /// The name of the secret's environment, for the rotation policy's words.
    let environmentName: String
    let now: Date
    /// The list is sorted by date, so a row without a status says the date it is sorted by.
    let showsModified: Bool
    let isDeleting: Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.backgroundProminence) private var backgroundProminence

    var body: some View {
        let status = secret.rotation.map { RotationText($0, environment: environmentName, now: now) }
        let second = secondLine(status)
        // Coloured text is unreadable on the accent colour of a focused selection.
        let onAccent = backgroundProminence == .increased
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(secret.key.display)
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(onAccent ? Color.white : Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let second {
                    secondLineView(second, onAccent: onAccent)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .opacity(isDeleting ? 0.4 : 1)
            if isDeleting {
                DotSpinner(shape: .bits, size: 14, label: "Deleting")
                    .foregroundStyle(onAccent ? Color.white : Color.secondary)
            }
        }
        .frame(height: second == nil ? Self.lineHeight : Self.twoLineHeight)
        .help(secret.key.display)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText(second)))
    }

    private struct SecondLine: Equatable {
        let text: String
        /// What VoiceOver says after the key.
        let spoken: String
        var symbol: String?
        var tone = ExpiryText.Tone.quiet
    }

    private func secondLine(_ status: RotationText?) -> SecondLine? {
        if let status, let phrase = status.duePhrase, let text = status.rowText {
            return SecondLine(text: text, spoken: "rotation \(phrase)", symbol: status.symbol, tone: status.tone)
        }
        if showsModified, let details = secret.details {
            let date = VaultFormat.modified(details.updatedAt)
            return SecondLine(text: date, spoken: "modified \(date)")
        }
        return nil
    }

    private func secondLineView(_ line: SecondLine, onAccent: Bool) -> some View {
        HStack(spacing: 4) {
            if let symbol = line.symbol {
                Image(systemName: symbol)
            }
            Text(line.text)
                .lineLimit(1)
        }
        .font(RelicTheme.metaFont)
        .foregroundStyle(onAccent ? Color.white.opacity(0.86) : line.tone.color(for: colorScheme))
    }

    private func spokenText(_ second: SecondLine?) -> String {
        var parts = [secret.key.display]
        if let second { parts.append(second.spoken) }
        if isDeleting { parts.append("deleting") }
        return parts.joined(separator: ", ")
    }
}

/// Rows that hold the place of an environment's secrets while they load.
struct SecretSkeletonRows: View {
    private static let widths: [CGFloat] = [148, 114, 162, 88, 132, 104, 156]

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ForEach(0 ..< Self.widths.count, id: \.self) { index in
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(RelicTheme.skeleton(for: colorScheme))
                .frame(width: Self.widths[index], height: 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: SecretRow.lineHeight)
                .opacity(1 - Double(index) * 0.13)
                .listRowSeparator(.hidden)
                .selectionDisabled()
        }
        .allowsHitTesting(false)
        // The dots in the detail column say "Loading secrets".
        .accessibilityHidden(true)
    }
}
