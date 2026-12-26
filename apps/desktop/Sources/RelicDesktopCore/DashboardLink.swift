import Foundation

/// The link at the end of the CLI's plan errors, with its lead-in:
/// "… Upgrade at: https://…", "… Upgrade at https://…" and "… Choose a plan at https://… to make changes."
///
/// It has to end the sentence and to be outside of quotation marks, so that a name that somebody
/// chose is never taken for one.
struct DashboardLink {
    static let dashboard = URL(string: "https://withrelic.com/dashboard")!
    static let host = "withrelic.com"

    let url: URL
    /// The sentence without the link and its lead-in.
    let rest: String

    init?(in text: String) {
        // The sanitizer cuts a long sentence with "…" and masks a link to another host, so the
        // address itself can be incomplete.
        let pattern = #/(?i)(?:^|\s)(?:—\s+)?(?:upgrade at:?\s+(?<upgrade>https:\S+)|choose a plan at\s+(?<choose>https:\S+)(?:\s+to make changes\.?)?)\s*$/#
        guard let match = text.firstMatch(of: pattern) else { return nil }
        let before = text[..<match.range.lowerBound]
        guard before.count(where: { $0 == "\"" }).isMultiple(of: 2), !match.0.contains("\"") else { return nil }
        let address = match.upgrade ?? match.choose ?? ""
        url = Self.trusted(address) ?? Self.dashboard
        rest = before.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Nil for anything but an https address on Relic's own site without a user, a password or a port.
    static func trusted(_ address: some StringProtocol) -> URL? {
        let address = address.trimmingCharacters(in: CharacterSet(charactersIn: ".,;"))
        guard !address.contains("…"), !address.contains(OutputSanitizer.redaction),
              let parts = URLComponents(string: address), parts.scheme == "https", parts.host == host,
              parts.user == nil, parts.password == nil, parts.port == nil
        else { return nil }
        return parts.url
    }
}
