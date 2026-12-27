import SwiftUI

/// A small grey word beside a name, for what is not the normal case: a link that replaces a
/// project's secret, a grant that nobody approved.
struct TagLabel: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(.quaternary))
            .fixedSize()
    }
}
