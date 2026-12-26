import Testing
@testable import RelicDesktopCore

/// `isValidKey` of `packages/bulk-import/validate.ts`.
@Suite("Names of secrets")
struct SecretKeyRuleTests {
    @Test(arguments: ["A", "_", "a", "Z9", "API_KEY", "_1", "__", "camelCase", "yes", String(repeating: "K", count: 100)])
    func takes(_ key: String) {
        #expect(SecretKeyRule.violation(of: key) == nil)
    }

    @Test(arguments: [
        "", " ", "1KEY", "9", "MY-KEY", "MY KEY", " KEY", "KEY ", "KEY\n", "KEY\0", "a.b", "a/b", "--yes", "@A", "[A", "`a", "{a",
        "É", "E\u{301}", "KEY\u{301}", "ключ", "Ａ", "KEY１", "KEY\u{200B}", "🔑",
    ])
    func refusesOtherCharacters(_ key: String) {
        #expect(SecretKeyRule.violation(of: key) == .characters)
    }

    @Test func refusesLongNames() {
        #expect(SecretKeyRule.maxLength == 100)
        #expect(SecretKeyRule.violation(of: String(repeating: "K", count: 101)) == .length)
        // What it may not contain comes first, because a shorter name wouldn't help.
        #expect(SecretKeyRule.violation(of: String(repeating: "-", count: 101)) == .characters)
        #expect(SecretKeyRule.violation(of: "1" + String(repeating: "K", count: 100)) == .characters)
    }
}
