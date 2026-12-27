import RelicDesktopCore
import SwiftUI

/// What a share or a refresh hands over: who gets it, how much, and the key that it is encrypted for.
/// All three come from the CLI's review, which is what the ticket is for.
struct ShareReviewRows: View {
    let review: ProjectStore.EnvironmentShareReview

    var body: some View {
        ShareTextRow(label: "Email", text: review.email)
        ShareTextRow(label: "Secrets", text: secrets)
        KeyFingerprintRow(fingerprint: review.keyFingerprint)
    }

    private var secrets: String {
        let count = review.secretCount.formatted()
        guard review.folderCount > 0 else { return count }
        return "\(count), with \(Plural.count(review.folderCount, "folder"))"
    }
}

/// A label with one line of text that can be longer than the row.
struct ShareTextRow: View {
    let label: String
    let text: String

    var body: some View {
        LabeledContent(label) {
            Text(verbatim: text)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(text)
        }
    }
}
