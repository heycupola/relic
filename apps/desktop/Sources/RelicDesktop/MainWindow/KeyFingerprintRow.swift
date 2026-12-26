import RelicDesktopCore
import SwiftUI

/// The "Key" row of a sheet that gives somebody a key: the fingerprint of the public key that
/// gets it. All of it is there, as the other person's `relic` prints it, because the two are
/// compared character by character. The row is two lines high whatever it holds.
struct KeyFingerprintRow: View {
    let fingerprint: String

    var body: some View {
        let lines = KeyFingerprint.lines(fingerprint)
        LabeledContent("Key") {
            VStack(alignment: .trailing, spacing: 2) {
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
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Key fingerprint")
        .accessibilityValue(Text(verbatim: KeyFingerprint.spoken(fingerprint)))
    }
}
