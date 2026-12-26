import AppKit
import SwiftUI

/// One line under a list that says what is not normal about it.
struct StatusLine: View {
    let text: String
    /// Every reason that applies, each as a sentence.
    let detail: String

    var body: some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity)
            .frame(height: 28)
            // The list's own background: rows scroll under the line.
            .background(Color(nsColor: .controlBackgroundColor))
            .overlay(alignment: .top) {
                Divider()
            }
            .help(detail)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: text))
            .accessibilityHint(Text(verbatim: detail))
    }
}
