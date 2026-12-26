import Foundation

/// Turns CLI diagnostics into a short, display-safe line. Strips terminal escapes and control
/// characters, redacts the values that were just submitted, and masks long token-like strings. A link
/// to Relic's own site stays readable, except for what follows a `#`.
public enum OutputSanitizer {
    public static let inspectLimit = 16 * 1024
    public static let redaction = "[redacted]"

    private static let ansi = try! NSRegularExpression(pattern: "\u{1B}(\\[[0-?]*[ -/]*[@-~]|\\][^\u{07}\u{1B}]*(\u{07}|\u{1B}\\\\)?|[@-Z\\\\-_])")
    private static let tokenLike = try! NSRegularExpression(pattern: "[A-Za-z0-9_\\-+/=.]{32,}")
    /// The host has to end after ".com", so neither "withrelic.com.example" nor "withrelic.com@example" is one.
    private static let relicLink = try! NSRegularExpression(
        pattern: "(?<![A-Za-z0-9])https://withrelic\\.com(?:[/?][^\\s\"'<>#\\\\]*|(?=[.,;:!]?(?:\\s|$)))")

    public static func clean(_ data: Data, redacting secrets: [String] = []) -> String {
        var text = String(decoding: data.prefix(inspectLimit), as: UTF8.self)
        for secret in secrets where secret.count >= 3 {
            text = text.replacingOccurrences(of: secret, with: redaction)
        }
        text = replace(ansi, in: text, with: "")
        text = maskTokens(in: text)
        var scalars = String.UnicodeScalarView()
        for scalar in text.unicodeScalars {
            if scalar == "\n" {
                scalars.append(scalar)
            } else if VaultListDecoder.isUnsafeScalar(scalar) {
                scalars.append(" ")
            } else {
                scalars.append(scalar)
            }
        }
        return String(scalars)
    }

    public static func summary(_ data: Data, redacting secrets: [String] = [], maxLength: Int = 240) -> String? {
        let lines = clean(data, redacting: secrets)
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("at ") }
        guard !lines.isEmpty else { return nil }
        let joined = lines.prefix(2).joined(separator: " — ")
        guard joined.count > maxLength else { return joined }
        return String(joined.prefix(maxLength - 1)) + "…"
    }

    private static func maskTokens(in text: String) -> String {
        var masked = ""
        var position = text.startIndex
        for match in relicLink.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let link = Range(match.range, in: text) else { continue }
            masked += replace(tokenLike, in: String(text[position..<link.lowerBound]), with: redaction)
            masked += text[link]
            position = link.upperBound
        }
        return masked + replace(tokenLike, in: String(text[position...]), with: redaction)
    }

    private static func replace(_ regex: NSRegularExpression, in text: String, with template: String) -> String {
        regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }
}
