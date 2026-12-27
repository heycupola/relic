import SwiftUI

/// A person in a row: the name over the email, or the email alone. Both come from Relic's server,
/// and Core has made them safe to show. The row is as high with one line as with two.
struct PersonLabel: View {
    let name: String?
    let email: String
    /// What VoiceOver adds about the person, when the row says it in a text of its own: "can view".
    var spokenSuffix: String?
    /// The tooltip of that text, which VoiceOver can't reach otherwise.
    var spokenHint: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: name ?? email)
                .font(RelicTheme.labelFont)
                .foregroundStyle(Color.primary)
                .lineLimit(1)
                .truncationMode(.middle)
            if name != nil {
                Text(verbatim: email)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        // With the form's own padding, 50 points.
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        // A long address is cut in the middle.
        .help(email)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText))
        .accessibilityHint(Text(verbatim: spokenHint ?? ""))
    }

    private var spokenText: String {
        [name, email, spokenSuffix].compactMap { $0 }.joined(separator: ", ")
    }
}
