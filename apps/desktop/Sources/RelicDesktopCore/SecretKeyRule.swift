/// What `relic secrets set` takes as a key: letters from A to Z, digits and underscores, not starting
/// with a digit, at most 100 of them. The CLI applies the rule to every key that it writes.
public enum SecretKeyRule {
    public static let maxLength = 100

    public enum Violation: Equatable, Sendable {
        /// A character that a key can't have, a digit at its start, or no character at all.
        case characters
        case length
    }

    /// Nil for a key that the CLI takes.
    public static func violation(of key: String) -> Violation? {
        guard let first = key.utf8.first, !isDigit(first),
              key.utf8.allSatisfy({ isLetter($0) || isDigit($0) }) else { return .characters }
        // Every character is one byte here.
        return key.utf8.count <= maxLength ? nil : .length
    }

    private static func isLetter(_ byte: UInt8) -> Bool {
        (0x41...0x5A).contains(byte) || (0x61...0x7A).contains(byte) || byte == 0x5F
    }

    private static func isDigit(_ byte: UInt8) -> Bool {
        (0x30...0x39).contains(byte)
    }
}
