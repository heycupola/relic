import Foundation

/// A port of `formatEnvValue` in `packages/tui/utils/bulkImport.ts`, so that a line copied here reads
/// back the same in the TUI and the CLI.
public enum EnvLine {
    /// One line for a .env file, quoted as the TUI quotes it. The plaintext is in the result.
    public static func format(key: String, value: String) -> String {
        "\(key)=\(quoted(value))"
    }

    // Scalars and not characters, because Swift reads "\r\n" as one character.
    private static func quoted(_ value: String) -> String {
        let scalars = value.unicodeScalars
        if scalars.contains("\n"), !scalars.contains(where: { $0 == "'" || $0 == "\r" }) { return "'\(value)'" }
        guard scalars.contains(where: { $0 == "#" || $0 == "\"" || $0 == "'" || isJavaScriptSpace($0) }) else {
            return value
        }
        var escaped = String.UnicodeScalarView()
        for scalar in scalars {
            switch scalar {
            case "\\": escaped.append(contentsOf: #"\\"#.unicodeScalars)
            case "\"": escaped.append(contentsOf: #"\""#.unicodeScalars)
            case "\n": escaped.append(contentsOf: #"\n"#.unicodeScalars)
            case "\r": escaped.append(contentsOf: #"\r"#.unicodeScalars)
            default: escaped.append(scalar)
            }
        }
        return "\"\(String(escaped))\""
    }

    /// `\s` of a JavaScript regular expression. It differs from Unicode's White_Space in U+0085 and U+FEFF.
    private static func isJavaScriptSpace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
        }
    }
}
