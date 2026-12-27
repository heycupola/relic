import RelicDesktopCore
import SwiftUI

/// The "Key" row of a sheet that gives somebody a key or values: the fingerprint of the public key that
/// gets them. All of it is there, as the other person's `relic` prints it, because the two are
/// compared character by character. The row is two lines high whatever it holds.
struct KeyFingerprintRow: View {
    let fingerprint: String
    var label = "Key"
    /// "Copy" beside the person's own key, for them to send.
    var onCopy: (@MainActor () -> Void)?

    var body: some View {
        if let onCopy {
            LabeledContent(label) {
                HStack(spacing: 8) {
                    text
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(verbatim: "\(label) fingerprint"))
                        .accessibilityValue(Text(verbatim: KeyFingerprint.spoken(fingerprint)))
                    Button("Copy", action: onCopy)
                        .controlSize(.small)
                        .fixedSize()
                        .accessibilityLabel(Text(verbatim: "Copy \(label)"))
                }
            }
        } else {
            LabeledContent(label) { text }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: "\(label) fingerprint"))
                .accessibilityValue(Text(verbatim: KeyFingerprint.spoken(fingerprint)))
        }
    }

    private var text: some View {
        let lines = KeyFingerprint.lines(fingerprint)
        return VStack(alignment: .trailing, spacing: 2) {
            ForEach(lines.indices, id: \.self) { index in
                Text(verbatim: lines[index])
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(Color.primary)
                    .textSelection(.enabled)
                    // Only a text that is no fingerprint this app knows can be longer than a line.
                    .lineLimit(lines.count == 1 ? 2 : 1)
                    .truncationMode(.middle)
                    .multilineTextAlignment(.trailing)
            }
        }
        .frame(minHeight: 32)
        .help(lines.joined(separator: "\n"))
    }
}
