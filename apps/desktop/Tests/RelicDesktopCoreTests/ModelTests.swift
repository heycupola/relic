import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Vault list decoding")
struct VaultListDecoderTests {
    @Test func decodesDocumentedShape() throws {
        let items = try VaultListDecoder.decode(Fixtures.listJSON)
        #expect(items.count == 2)
        #expect(items[0] == Fixtures.item("itm_a1", "Stripe test key", revision: 3, links: 2))
        #expect(items[1].kind == .login)
        #expect(items[1].updatedAt == Date(timeIntervalSince1970: 1_700_000_500))
    }

    @Test func ignoresUndocumentedValueLikeKeys() throws {
        let json = Data(#"[{"id":"x","name":"n","kind":"secret","revision":1,"updatedAt":0,"linkCount":0,"fields":{"value":"synthetic-should-not-surface"},"value":"nope"}]"#.utf8)
        let items = try VaultListDecoder.decode(json)
        #expect(items.count == 1)
        #expect(!String(describing: items).contains("synthetic-should-not-surface"))
    }

    @Test func acceptsEmptyArray() throws {
        #expect(try VaultListDecoder.decode(Data("[]".utf8)).isEmpty)
    }

    @Test(arguments: [
        #"{"items":[]}"#,
        #"not json"#,
        #"[{"id":"x","name":"n","kind":"api","revision":1,"updatedAt":0}]"#,
        #"[{"id":"x","name":"n","kind":"api","revision":"1","updatedAt":0,"linkCount":0}]"#,
    ])
    func rejectsMalformed(_ json: String) {
        #expect(throws: VaultListDecodingError.malformed) { try VaultListDecoder.decode(Data(json.utf8)) }
    }

    @Test(arguments: [
        (#"[{"id":"","name":"n","kind":"api","revision":1,"updatedAt":0,"linkCount":0}]"#, "id"),
        (#"[{"id":"x","name":"n","kind":"api","revision":-1,"updatedAt":0,"linkCount":0}]"#, "revision"),
        (#"[{"id":"x","name":"n","kind":"api","revision":1.5,"updatedAt":0,"linkCount":0}]"#, "revision"),
        (#"[{"id":"x","name":"n","kind":"api","revision":1,"updatedAt":-5,"linkCount":0}]"#, "updatedAt"),
        (#"[{"id":"x","name":"n","kind":"api","revision":1,"updatedAt":0,"linkCount":-2}]"#, "linkCount"),
        (#"[{"id":"x\n","name":"n","kind":"api","revision":1,"updatedAt":0,"linkCount":0}]"#, "id"),
    ])
    func rejectsInvalidFields(_ json: String, field: String) {
        #expect(throws: VaultListDecodingError.invalidField(field)) { try VaultListDecoder.decode(Data(json.utf8)) }
    }

    @Test(arguments: [("itm_A-9", true), ("x", true), (String(repeating: "a", count: 128), true),
                      ("", false), ("has space", false), ("a/b", false), ("ünï", false), (String(repeating: "a", count: 129), false)])
    func referenceFormatMatchesCLI(_ id: String, valid: Bool) {
        #expect(VaultListDecoder.isReference(id) == valid)
    }

    @Test func enforcesSizeAndCountLimits() {
        #expect(throws: VaultListDecodingError.tooLarge) { try VaultListDecoder.decode(Fixtures.listJSON, maxBytes: 10) }
        #expect(throws: VaultListDecodingError.tooManyItems) { try VaultListDecoder.decode(Fixtures.listJSON, maxItems: 1) }
    }

    @Test func dropsDuplicateIDsAndNeutralizesSpoofingCharacters() throws {
        let json = Data(#"[{"id":"x","name":"a\u202Egnp.exe\nnext","kind":"api","revision":1,"updatedAt":0,"linkCount":0},{"id":"x","name":"dup","kind":"api","revision":1,"updatedAt":0,"linkCount":0}]"#.utf8)
        let items = try VaultListDecoder.decode(json)
        #expect(items.count == 1)
        #expect(items[0].name == "a gnp.exe next")
    }

    @Test func unknownKindsAreKeptForDisplay() throws {
        let json = Data(#"[{"id":"x","name":"Prod DB","kind":"database","revision":2,"updatedAt":0,"linkCount":1}]"#.utf8)
        let item = try #require(try VaultListDecoder.decode(json).first)
        #expect(item.kind == nil)
        #expect(item.kindDisplayName == "Database")
    }
}

@Suite("New credential payloads")
struct NewCredentialTests {
    private func object(_ data: Data) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func apiPayloadMatchesContract() throws {
        let data = try NewCredential.api(name: "  Stripe test  ", value: "sk_test_synthetic").stdinPayload()
        let json = try object(data)
        #expect(json["kind"] as? String == "api")
        #expect(json["name"] as? String == "Stripe test")
        #expect(json["fields"] as? [String: String] == ["value": "sk_test_synthetic"])
        #expect(Set(json.keys) == ["kind", "name", "fields"])
    }

    @Test func secretPayloadPreservesValueExactly() throws {
        let raw = "  line1\n\"quoted\"\\ \u{1F511}  "
        let json = try object(try NewCredential.secret(name: "Webhook", value: raw).stdinPayload())
        #expect(json["kind"] as? String == "secret")
        #expect((json["fields"] as? [String: String])?["value"] == raw)
    }

    @Test func loginPayloadWithAndWithoutURL() throws {
        let withURL = try object(try NewCredential.login(name: "GitHub", username: " octo ", password: "pw-synthetic", url: " https://github.com ").stdinPayload())
        #expect(withURL["kind"] as? String == "login")
        #expect(withURL["fields"] as? [String: String] == ["username": "octo", "password": "pw-synthetic", "url": "https://github.com"])

        let withoutURL = try object(try NewCredential.login(name: "GitHub", username: "octo", password: "pw", url: "  ").stdinPayload())
        #expect(withoutURL["fields"] as? [String: String] == ["username": "octo", "password": "pw"])
    }

    @Test(arguments: [
        NewCredential.api(name: "  ", value: "v"),
        NewCredential.api(name: "a\nb", value: "v"),
        NewCredential.api(name: String(repeating: "n", count: 201), value: "v"),
        NewCredential.secret(name: "n", value: ""),
        NewCredential.secret(name: "n", value: "has\0nul"),
        NewCredential.secret(name: "n", value: String(repeating: "x", count: 32 * 1024 + 1)),
        NewCredential.login(name: "n", username: " ", password: "p", url: nil),
        NewCredential.login(name: "n", username: "u", password: "", url: nil),
        NewCredential.login(name: "n", username: "u", password: "p", url: "example.com"),
        NewCredential.login(name: "n", username: "u", password: "p", url: "javascript:alert(1)"),
    ])
    func rejectsInvalidInput(_ credential: NewCredential) {
        #expect {
            _ = try credential.stdinPayload()
        } throws: { error in
            if case .invalidInput = error as? VaultError { return true }
            return false
        }
    }

    @Test func secretValuesCoverOnlySecrets() {
        #expect(NewCredential.api(name: "n", value: "v1").secretValues == ["v1"])
        #expect(NewCredential.login(name: "n", username: "u", password: "p1", url: nil).secretValues == ["p1"])
    }
}

@Suite("Secret generator")
struct SecretGeneratorTests {
    @Test func usesSystemCSPRNGAndHonorsLength() throws {
        let generator = SecretGenerator()
        let a = try generator.generate(.password)
        let b = try generator.generate(.password)
        #expect(a.count == 24)
        #expect(a != b)
    }

    @Test func includesEverySelectedClass() throws {
        let generator = SecretGenerator()
        for _ in 0..<200 {
            let value = try generator.generate(.init(length: 8))
            #expect(value.contains { $0.isLowercase })
            #expect(value.contains { $0.isUppercase })
            #expect(value.contains { $0.isNumber })
            #expect(value.contains(where: { SecretGenerator.symbolSet.contains($0) }))
        }
    }

    @Test func tokenHasNoSymbolsAndAvoidAmbiguousWorks() throws {
        let generator = SecretGenerator()
        let token = try generator.generate(.token)
        #expect(token.count == 40)
        #expect(token.allSatisfy { $0.isLetter || $0.isNumber })
        let clear = try generator.generate(.init(length: 128, avoidAmbiguous: true))
        #expect(!clear.contains(where: { SecretGenerator.ambiguous.contains($0) }))
    }

    @Test func rejectionSamplingDiscardsBiasedBytes() throws {
        // Digits only: 256 % 10 = 6, so bytes 250...255 must be discarded rather than mapped.
        let generator = SecretGenerator(random: SequenceRandom(bytes: [255, 250, 3, 254, 17]))
        let value = try generator.generate(.init(length: 8, lowercase: false, uppercase: false, digits: true, symbols: false))
        #expect(value == "37373737")
    }

    @Test func validatesOptions() {
        let generator = SecretGenerator()
        #expect(throws: SecretGenerator.GeneratorError.noCharacterClasses) {
            try generator.generate(.init(length: 16, lowercase: false, uppercase: false, digits: false, symbols: false))
        }
        #expect(throws: SecretGenerator.GeneratorError.invalidLength) { try generator.generate(.init(length: 4)) }
        #expect(throws: SecretGenerator.GeneratorError.invalidLength) { try generator.generate(.init(length: 129)) }
        #expect(throws: SecretGenerator.GeneratorError.randomSourceFailed) {
            try SecretGenerator(random: FailingRandom()).generate(.password)
        }
    }
}

@Suite("Search")
struct VaultSearchTests {
    let items = [
        Fixtures.item("1", "Stripe test key", updated: 1_000),
        Fixtures.item("2", "Production Stripe", updated: 3_000),
        Fixtures.item("3", "GitHub", kind: "login", updated: 2_000),
        Fixtures.item("4", "Café webhook", kind: "secret", updated: 4_000),
        Fixtures.item("5", "sTRiPe", updated: 500),
    ]

    @Test func emptyQuerySortsByRecency() {
        #expect(VaultSearch.results(for: "  ", in: items).map(\.id) == ["4", "2", "3", "1", "5"])
    }

    @Test func ranksExactThenPrefixThenWordPrefix() {
        #expect(VaultSearch.results(for: "stripe", in: items).map(\.id) == ["5", "1", "2"])
    }

    @Test func supportsSubsequenceAndMultipleTokens() {
        #expect(VaultSearch.results(for: "gthb", in: items).map(\.id) == ["3"])
        #expect(VaultSearch.results(for: "stripe test", in: items).map(\.id) == ["1"])
    }

    @Test func foldsDiacriticsAndMatchesKind() {
        #expect(VaultSearch.results(for: "cafe", in: items).map(\.id) == ["4"])
        #expect(VaultSearch.results(for: "login", in: items).map(\.id) == ["3"])
    }

    @Test func filtersByKind() {
        #expect(VaultSearch.results(for: "", in: items, kind: .secret).map(\.id) == ["4"])
        #expect(VaultSearch.results(for: "stripe", in: items, kind: .login).isEmpty)
    }
}

@Suite("Output sanitizer")
struct OutputSanitizerTests {
    @Test func stripsEscapesControlsAndStackFrames() {
        let raw = Data("\u{1B}[31mError:\u{1B}[0m vault failed\u{07}\n    at foo (cli.js:1)\n\u{1B}]8;;http://x\u{07}link\u{1B}]8;;\u{07}\n".utf8)
        #expect(OutputSanitizer.summary(raw) == "Error: vault failed — link")
    }

    @Test func redactsSubmittedValuesAndTokens() {
        let raw = Data("bad value hunter2-synthetic and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl".utf8)
        let summary = OutputSanitizer.summary(raw, redacting: ["hunter2-synthetic"]) ?? ""
        #expect(!summary.contains("hunter2"))
        #expect(!summary.contains("eyJhbGci"))
        #expect(summary == "bad value [redacted] and [redacted]")
    }

    @Test func truncatesAndHandlesEmpty() {
        #expect(OutputSanitizer.summary(Data("   \n\n".utf8)) == nil)
        let long = OutputSanitizer.summary(Data(String(repeating: "word ", count: 200).utf8), maxLength: 50) ?? ""
        #expect(long.count == 50)
        #expect(long.hasSuffix("…"))
    }
}
