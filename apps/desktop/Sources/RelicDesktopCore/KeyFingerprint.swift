/// The fingerprint of a person's public key, as the CLI prints it for somebody to compare with what the
/// other person sees: upper case, in groups of four.
public enum KeyFingerprint {
    private static let groupLength = 4
    private static let groupsInLine = 8

    /// Lines of eight groups, so that the 64 characters of a fingerprint stand in two lines of a sheet's
    /// row. Nothing is left out: the person compares all of it. A text that isn't hexadecimal is no
    /// fingerprint that the app knows, and comes back as it is.
    public static func lines(_ fingerprint: String) -> [String] {
        let groups = groups(of: fingerprint)
        guard !groups.isEmpty else { return [fingerprint] }
        return stride(from: 0, to: groups.count, by: groupsInLine).map { start in
            groups[start..<min(start + groupsInLine, groups.count)].joined(separator: " ")
        }
    }

    /// In one line, to paste into a message: the same groups that the other person sees.
    public static func text(_ fingerprint: String) -> String {
        lines(fingerprint).joined(separator: " ")
    }

    /// For VoiceOver, which reads a group of letters and digits as a word: every character on its own,
    /// with a pause after each group.
    public static func spoken(_ fingerprint: String) -> String {
        let groups = groups(of: fingerprint)
        guard !groups.isEmpty else { return fingerprint }
        return groups.map { $0.map(String.init).joined(separator: " ") }.joined(separator: ", ")
    }

    private static func groups(of fingerprint: String) -> [String] {
        let characters = Array(fingerprint.uppercased())
        guard !characters.isEmpty, characters.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return [] }
        return stride(from: 0, to: characters.count, by: groupLength).map { start in
            String(characters[start..<min(start + groupLength, characters.count)])
        }
    }
}
