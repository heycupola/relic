import Testing
@testable import RelicDesktopCore

@Suite("Key fingerprint")
struct KeyFingerprintTests {
    private static let key = "0f3a9c1d7e2b4a6588c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6"

    @Test func aFingerprintStandsInTwoLinesOfEightGroups() {
        #expect(KeyFingerprint.lines(Self.key) == [
            "0F3A 9C1D 7E2B 4A65 88C0 D1E2 F3A4 B5C6",
            "D7E8 F90A 1B2C 3D4E 5F60 7182 93A4 B5C6",
        ])
        // All of it is there, as the CLI prints it.
        #expect(KeyFingerprint.text(Self.key) == KeyFingerprint.lines(Self.key).joined(separator: " "))
        #expect(KeyFingerprint.lines(Self.key).joined(separator: " ").replacingOccurrences(of: " ", with: "")
            == Self.key.uppercased())
    }

    @Test func aShorterOneKeepsWhatItHas() {
        #expect(KeyFingerprint.lines("ab12cd") == ["AB12 CD"])
        #expect(KeyFingerprint.lines(String(repeating: "a", count: 36)) == [
            "AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA", "AAAA",
        ])
    }

    @Test func whatIsNoFingerprintIsNotRearranged() {
        for text in ["", "not a key", "ab12 cd34", "ａｂ１２", "ab12\u{202E}cd"] {
            #expect(KeyFingerprint.lines(text) == [text])
            #expect(KeyFingerprint.spoken(text) == text)
        }
    }

    @Test func voiceOverGetsEveryCharacter() {
        #expect(KeyFingerprint.spoken("ab12cd34") == "A B 1 2, C D 3 4")
    }
}
