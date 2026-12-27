import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Vault kinds")
struct VaultKindTests {
    /// `VAULT_KIND_SPECS` as text: "!" is a required field, "*" a secret one, "¶" one of several lines.
    private static let table: [String: String] = [
        "api": "value!* key_id url | expiry | primary value",
        "login": "username! password!* url | expiry | primary password | generate password",
        "database": "url* host port:port database username password* | expiry | primary url | one of url,host"
            + " | generate password",
        "ssh": "private_key!*¶ public_key¶ passphrase* host username | expiry | primary private_key",
        "certificate": "certificate!¶ private_key*¶ chain¶ passphrase* | expiry | primary certificate",
        "file": "filename! content!*¶ | primary content",
        "note": "body!*¶ | primary body",
        "secret": "value!* | expiry | primary value | generate value",
    ]

    private func line(_ kind: CredentialKind) -> String {
        var parts = [kind.fields.map { field in
            field.name + (field.isRequired ? "!" : "") + (field.isSecret ? "*" : "") + (field.isMultiline ? "¶" : "")
                + (field.format == .port ? ":port" : "")
        }.joined(separator: " ")]
        if kind.hasExpiry { parts.append("expiry") }
        parts.append("primary \(kind.primaryField)")
        if !kind.needsOneOf.isEmpty { parts.append("one of " + kind.needsOneOf.joined(separator: ",")) }
        // The CLI generates no API key.
        if let field = kind.generatedField, kind != .api { parts.append("generate \(field)") }
        return parts.joined(separator: " | ")
    }

    @Test(arguments: CredentialKind.allCases)
    func theTableIsTheOneOfTheCLI(_ kind: CredentialKind) {
        #expect(line(kind) == Self.table[kind.rawValue])
        #expect((kind.needsOneOfSentence == nil) == kind.needsOneOf.isEmpty)
        #expect(kind.field(kind.primaryField) != nil)
        #expect((VaultSection.standardKinds + VaultSection.optionalKinds).count { $0 == kind.rawValue } == 1)
    }

    /// The CLI's own file, where the whole repository is checked out. A change there has to come here too.
    @Test func theTableIsTheOneInTheRepository() throws {
        let model = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath().deletingLastPathComponent()
            .appending(path: "../../../../apps/cli/lib/vault-model.ts").standardizedFileURL
        guard let source = try? String(contentsOf: model, encoding: .utf8) else { return }
        let kinds = try #require(source.firstMatch(of: #/VAULT_KINDS: readonly VaultKind\[\] = \[([^\]]*)\]/#)).1
        #expect(kinds.matches(of: #/"([^"]+)"/#).map { String($0.1) } == CredentialKind.allCases.map(\.rawValue))
        #expect(source.contains("MAX_NAME_LENGTH = \(NewCredential.maxNameLength);"))
        #expect(source.contains("MAX_FIELD_BYTES = 8 * 1024;"))
        #expect(source.contains("MAX_TEXT_BYTES = 64 * 1024;"))
        #expect(source.contains("MAX_ITEM_BYTES = \(CredentialKind.maxItemBytes / 1024) * 1024;"))
        #expect(source.contains("MAX_VAULT_INPUT_BYTES = \(NewCredential.maxPayloadBytes / 1024) * 1024;"))

        let start = try #require(source.range(of: "export const VAULT_KIND_SPECS")).upperBound
        let end = try #require(source.range(of: "\n};", range: start..<source.endIndex)).lowerBound
        var found: [String: String] = [:]
        for block in source[start..<end].matches(of: #/\n  (\w+): \{\n(.*?)\n  \},/#.dotMatchesNewlines()) {
            found[String(block.1)] = try Self.line(ofSpec: String(block.2))
        }
        #expect(found == Self.table)
    }

    private static func line(ofSpec spec: String) throws -> String {
        var fields: [String] = [], hasExpiry = false
        for call in spec.matches(of: #/\b(?:(line|text)\("(\w+)", "[^"]*"(?:, \{([^}]*)\})?\)|(expiresAt)\(\))/#) {
            guard let shape = call.1, let name = call.2 else {
                hasExpiry = true
                continue
            }
            var rest = String(call.3 ?? "")
            var field = String(name)
            for (option, mark) in [("required: true", "!"), ("secret: true", "*")] where rest.contains(option) {
                field += mark
                rest = rest.replacingOccurrences(of: option, with: "")
            }
            if shape == "text" { field += "¶" }
            if let format = rest.firstMatch(of: #/format: "(\w+)"/#) {
                field += ":\(format.1)"
                rest = rest.replacing(format.0, with: "")
            }
            // An option that this test doesn't know.
            #expect(!rest.contains { $0.isLetter }, "\(name): \(rest)")
            fields.append(field)
        }
        // Every entry of the list was one of the three calls.
        #expect(fields.count + (hasExpiry ? 1 : 0) == spec.matches(of: #/\b(?:line|text|expiresAt)\(/#).count)
        var parts = [fields.joined(separator: " ")]
        if hasExpiry { parts.append("expiry") }
        parts.append("primary \(try #require(spec.firstMatch(of: #/primary: "(\w+)"/#)).1)")
        if let list = spec.firstMatch(of: #/requireOneOf: \[([^\]]*)\]/#) {
            parts.append("one of " + list.1.matches(of: #/"(\w+)"/#).map { String($0.1) }.joined(separator: ","))
        }
        if let field = spec.firstMatch(of: #/generate: "(\w+)"/#) { parts.append("generate \(field.1)") }
        return parts.joined(separator: " | ")
    }

    @Test func labelsAndNamesOfKinds() {
        #expect(CredentialKind.allCases.map(\.displayName) == [
            "API Key", "Login", "Database", "SSH Key", "Certificate", "File", "Secure Note", "Secret",
        ])
        #expect(Set(CredentialKind.allCases.map(\.symbolName)).count == 8)
        #expect(CredentialKind.file.field("content")?.bareNoun == "content")
        #expect(CredentialKind.api.field("value")?.bareNoun == "API key")
        #expect(CredentialKind.allCases.map { SecretGenerator.Options.recommended(for: $0) == .password } == [
            false, true, true, false, false, false, false, false,
        ])
    }

    // MARK: One field

    private func refusal(_ kind: CredentialKind, _ field: String, _ text: String) -> String? {
        do {
            _ = try kind.validated(text, for: field)
            return nil
        } catch {
            guard case .invalidInput(let sentence) = error else { return "\(error)" }
            return sentence
        }
    }

    @Test func aRefusalNamesTheField() {
        let line = String(repeating: "x", count: 8 * 1024), text = String(repeating: "x", count: 64 * 1024)
        #expect(refusal(.api, "password", "x") == "This field can’t be saved here.")
        #expect(refusal(.api, "expires_at", "2100-01-01T00:00:00Z") == "This field can’t be saved here.")
        #expect(refusal(.api, "value", line) == nil)
        #expect(refusal(.api, "value", line + "x") == "An API key can be at most 8 KB.")
        #expect(refusal(.ssh, "host", String(repeating: "é", count: 4 * 1024) + "x") == "A host can be at most 8 KB.")
        #expect(refusal(.file, "content", text) == nil)
        #expect(refusal(.file, "content", text + "x") == "The content can be at most 64 KB.")
        #expect(refusal(.note, "body", "a\0b") == "A note can’t contain NUL characters.")
        #expect(refusal(.ssh, "username", "a\0b") == "A username can’t contain NUL characters.")
        for end in ["\n", "\r", "\r\n"] {
            #expect(refusal(.ssh, "passphrase", "x" + end)
                == "A passphrase must be one line. Remove the line breaks, also at the end.")
            #expect(refusal(.database, "database", "a\(end)b")
                == "A database name must be one line. Remove the line breaks, also at the end.")
            #expect(refusal(.certificate, "chain", "a\(end)b\(end)") == nil)
        }
        #expect(refusal(.api, "key_id", "a\tb") == "A key ID can’t contain control characters.")
        #expect(refusal(.api, "value", "a\tb") == nil)
        #expect(refusal(.ssh, "public_key", "a\tb\u{1b}") == nil)
    }

    @Test(arguments: ["0", "65536", "99999", "123456", "-1", "+1", "1.5", "80 80", "５", "abc"])
    func aPortIsANumber(_ port: String) {
        #expect(refusal(.database, "port", port) == "A port is a number from 1 to 65535.")
    }

    @Test func aPortCanBeWrittenAsTheCLITakesIt() throws {
        for port in ["1", "5432", "65535", "00080"] {
            #expect(try CredentialKind.database.validated(" \(port)\n", for: "port") == port)
        }
    }

    @Test func onlyAWebsiteHasToBeOne() throws {
        for kind in [CredentialKind.api, .login] {
            #expect(refusal(kind, "url", "example.com")
                == "Enter a full website address starting with https://, or leave it empty.")
            #expect(try kind.validated(" https://example.com/a ", for: "url") == "https://example.com/a")
        }
        let connection = " postgres://u:p@localhost/db?sslmode=disable "
        #expect(try CredentialKind.database.validated(connection, for: "url") == connection)
    }

    @Test func onlyWhatPeopleReadIsTrimmed() throws {
        for kind in CredentialKind.allCases {
            for field in kind.fields where field.format == nil && field.name != "url" {
                let padded = "  a b\t"
                let isKept = field.isSecret || field.isMultiline
                let kept = isKept ? padded : "a b"
                #expect(try kind.validated(padded, for: field.name) == kept, "\(kind) \(field.name)")
                #expect(try kind.validated("", for: field.name) == nil)
                #expect(try kind.validated(" ", for: field.name) == (isKept ? " " : nil))
            }
        }
        #expect(try CredentialKind.login.validated(" \n", for: "url") == nil)
        let key = "\n-----BEGIN KEY-----\r\nabc\r\n-----END KEY-----\r\n"
        #expect(try CredentialKind.ssh.validated(key, for: "private_key").map { Array($0.utf8) } == Array(key.utf8))
    }

    @Test func aKindSaysWhatIsMissing() {
        #expect(CredentialKind.login.isComplete(with: ["username", "password"]))
        #expect(!CredentialKind.login.isComplete(with: ["password", "url"]))
        #expect(CredentialKind.database.isComplete(with: ["url"]))
        #expect(CredentialKind.database.isComplete(with: ["host"]))
        #expect(!CredentialKind.database.isComplete(with: ["port", "password"]))
    }
}

@Suite("New credentials of every kind")
struct NewCredentialKindTests {
    private static let future = Date(timeIntervalSince1970: 4_102_444_800)

    @Test(arguments: [
        (NewCredential(kind: .api, name: "A", fields: ["value": "v", "key_id": " k ", "url": "https://a.example/b"]),
         #"{"fields":{"key_id":"k","url":"https://a.example/b","value":"v"},"kind":"api","name":"A"}"#),
        (NewCredential(kind: .login, name: "L", fields: ["username": "u", "password": "p", "url": " "],
                       expiresAt: future),
         #"{"fields":{"expires_at":"2100-01-01T00:00:00.000Z","password":"p","username":"u"},"#
            + #""kind":"login","name":"L"}"#),
        (NewCredential(kind: .database, name: "D", fields: [
            "url": "postgres://u@h/d", "host": "h", "port": "5432", "database": "d", "username": "u", "password": " p ",
        ]),
         #"{"fields":{"database":"d","host":"h","password":" p ","port":"5432","url":"postgres://u@h/d","#
            + #""username":"u"},"kind":"database","name":"D"}"#),
        (NewCredential(kind: .ssh, name: "S", fields: ["private_key": "a\nb\n", "public_key": "", "host": "h"]),
         #"{"fields":{"host":"h","private_key":"a\nb\n"},"kind":"ssh","name":"S"}"#),
        (NewCredential(kind: .certificate, name: "C", fields: ["certificate": "a\r\nb", "chain": "c\n"]),
         #"{"fields":{"certificate":"a\r\nb","chain":"c\n"},"kind":"certificate","name":"C"}"#),
        (NewCredential(kind: .file, name: "F", fields: ["filename": " a.json ", "content": "{\"a\": 1}\n"]),
         #"{"fields":{"content":"{\"a\": 1}\n","filename":"a.json"},"kind":"file","name":"F"}"#),
        (NewCredential(kind: .note, name: "N", fields: ["body": "Grüße\n東京"]),
         #"{"fields":{"body":"Grüße\n東京"},"kind":"note","name":"N"}"#),
        (NewCredential(kind: .secret, name: "V", fields: ["value": "v"]),
         #"{"fields":{"value":"v"},"kind":"secret","name":"V"}"#),
    ])
    func theDocumentIsExact(_ credential: NewCredential, _ document: String) throws {
        #expect(String(decoding: try credential.stdinPayload(), as: UTF8.self) == document)
    }

    @Test func theOldNamesMakeTheSameItems() {
        #expect(NewCredential.api(name: "A", value: "v")
            == NewCredential(kind: .api, name: "A", fields: ["value": "v"]))
        #expect(NewCredential.secret(name: "S", value: "v", expiresAt: Self.future)
            == NewCredential(kind: .secret, name: "S", fields: ["value": "v"], expiresAt: Self.future))
        #expect(NewCredential.login(name: "L", username: "u", password: "p", url: nil)
            == NewCredential(kind: .login, name: "L", fields: ["username": "u", "password": "p"]))
        #expect(NewCredential.login(name: "L", username: "u", password: "p", url: "x").fields["url"] == "x")
    }

    private func refuses(_ kind: CredentialKind, _ fields: [String: String], expiresAt: Date? = nil, _ sentence: String,
                         _ location: SourceLocation = #_sourceLocation) {
        #expect(throws: VaultError.invalidInput(sentence), sourceLocation: location) {
            try NewCredential(kind: kind, name: "n", fields: fields, expiresAt: expiresAt).stdinPayload()
        }
    }

    @Test func whatIsMissingIsNamed() {
        refuses(.api, [:], "Enter an API key.")
        refuses(.login, ["username": " ", "password": "p"], "Enter a username.")
        refuses(.ssh, ["public_key": "x"], "Enter a private key.")
        refuses(.certificate, ["private_key": "x"], "Enter a certificate.")
        refuses(.file, ["content": "x"], "Enter a file name.")
        refuses(.file, ["filename": "x"], "Enter the content.")
        refuses(.note, ["body": ""], "Enter a note.")
        refuses(.database, ["port": "1", "host": " "], "A database needs a connection URL or a host.")
        refuses(.note, ["body": "x", "value": "y"], "This field can’t be saved here.")
        for kind in [CredentialKind.file, .note] {
            refuses(kind, ["filename": "f", "content": "x", "body": "x"].filter { kind.field($0.key) != nil },
                    expiresAt: Self.future, "Files and secure notes have no expiration.")
        }
    }

    @Test func allFieldsTogetherHaveALimit() throws {
        let text = String(repeating: "k", count: 64 * 1024)
        let full = ["certificate": text, "private_key": text]
        let sentence = "The item is too large. Its fields can hold 128 KB together."
        #expect(throws: Never.self) { try NewCredential(kind: .certificate, name: "n", fields: full).stdinPayload() }
        refuses(.certificate, full.merging(["passphrase": "x"]) { $1 }, sentence)
        // The CLI counts the date too.
        refuses(.certificate, full, expiresAt: Self.future, sentence)
        // Each line break takes two bytes in the document, and that has a limit of its own.
        let lines = String(repeating: "\n", count: 64 * 1024)
        refuses(.certificate, ["certificate": lines, "chain": lines], "The credential is too large.")
        #expect(throws: Never.self) {
            let slashes = String(repeating: "/", count: 64 * 1024)
            let fields = ["certificate": slashes, "chain": slashes]
            _ = try NewCredential(kind: .certificate, name: "n", fields: fields).stdinPayload()
        }
    }

    @Test func secretsAreTheOnesOfTheKind() {
        let fields = ["url": "s1", "host": "h", "password": "s2", "username": "u"]
        #expect(NewCredential(kind: .database, name: "n", fields: fields).secretValues == ["s1", "s2"])
        let certificate = NewCredential(kind: .certificate, name: "n", fields: ["certificate": "c", "private_key": "s"])
        #expect(certificate.secretValues == ["s"])
    }
}

@Suite("Changing every kind")
struct VaultItemChangeKindTests {
    private func change(_ name: String? = nil, _ fields: [String: String] = [:],
                        without removed: Set<String> = []) -> VaultItemChange {
        VaultItemChange(name: name, fields: fields.mapValues { SecretValue($0) }, removed: removed)
    }

    private func refuses(_ change: VaultItemChange, of kind: CredentialKind?, having present: [String]? = nil,
                         _ sentence: String, _ location: SourceLocation = #_sourceLocation) {
        #expect(throws: VaultError.invalidInput(sentence), sourceLocation: location) {
            try change.validated(for: kind, having: present)
        }
    }

    @Test func aRemovedFieldIsNull() throws {
        let both = try change(" New ", ["key_id": " a/b "], without: ["url"]).validated(for: .api)
        #expect(String(decoding: try both.stdinPayload(), as: UTF8.self)
            == #"{"fields":{"key_id":"a/b","url":null},"name":"New"}"#)
        let removal = try change(without: ["host", "public_key"]).validated(for: .ssh)
        #expect(String(decoding: try removal.stdinPayload(), as: UTF8.self)
            == #"{"fields":{"host":null,"public_key":null}}"#)
        #expect(!change(without: ["host"]).isEmpty)
        #expect(try change("New").validated(for: .note).stdinPayload() == Data(#"{"name":"New"}"#.utf8))
    }

    @Test func whatCantBeRemovedIsNamed() {
        refuses(change(without: ["password"]), of: .login, "A password can’t be removed.")
        refuses(change(without: ["content"]), of: .file, "The content can’t be removed.")
        refuses(change(without: ["value"]), of: .api, "An API key can’t be removed.")
        refuses(change(without: ["value"]), of: .login, "This field can’t be saved here.")
        refuses(change(without: ["expires_at"]), of: .login, "This field can’t be saved here.")
        refuses(change(nil, ["url": "https://a.example"], without: ["url"]), of: .login,
                "A website can’t be changed and removed at the same time.")
    }

    @Test func aDatabaseKeepsAURLOrAHost() throws {
        let sentence = "A database needs a connection URL or a host."
        refuses(change(without: ["host"]), of: .database, having: ["host", "port"], sentence)
        refuses(change(without: ["host", "url"]), of: .database, having: ["host", "url"], sentence)
        #expect(throws: Never.self) {
            _ = try change(without: ["host"]).validated(for: .database, having: ["host", "url"])
            _ = try change(nil, ["url": "postgres://h"], without: ["host"]).validated(for: .database, having: ["host"])
            // Without the item's fields only the CLI can know.
            _ = try change(without: ["host"]).validated(for: .database)
        }
    }

    @Test func aFieldWithoutTextIsNoChange() throws {
        refuses(change(nil, ["username": " ", "password": ""]), of: .login, "Nothing was changed.")
        let rest = try change("n", ["username": " ", "url": ""]).validated(for: .login)
        #expect(rest.fields.isEmpty && rest.name == "n")
        // An empty field that is removed is only that.
        #expect(try change(nil, ["url": " "], without: ["url"]).validated(for: .login).removed == ["url"])
    }

    @Test func aKindOfANewerCLIHasOnlyItsName() throws {
        #expect(try change("n").validated(for: nil).name == "n")
        refuses(change("n", ["value": "x"]), of: nil, "This field can’t be saved here.")
        refuses(change("n", without: ["value"]), of: nil, "This field can’t be saved here.")
    }

    @Test func aChangeHasTheLimitsOfAnItem() throws {
        let text = String(repeating: "k", count: 64 * 1024), lines = String(repeating: "\n", count: 64 * 1024)
        refuses(change(nil, ["certificate": text, "chain": text, "passphrase": "x"]), of: .certificate,
                "The item is too large. Its fields can hold 128 KB together.")
        let escaped = try change(nil, ["certificate": lines, "chain": lines]).validated(for: .certificate)
        #expect(throws: VaultError.invalidInput("The change is too large.")) { try escaped.stdinPayload() }
    }

    @Test func secretsAreTheOnesOfTheKind() throws {
        let typed = ["url": "https://a.example", "username": "u"]
        #expect(try change(nil, typed).validated(for: .login).secretValues.isEmpty)
        #expect(try change(nil, typed).validated(for: .database).secretValues == ["https://a.example"])
        // Until the kind is known, every value is one.
        #expect(change(nil, typed).secretValues.count == 2)
    }
}

@Suite("The text of a file")
struct VaultFileTextTests {
    private func refuses(_ data: Data, _ sentence: String, _ location: SourceLocation = #_sourceLocation) {
        #expect(throws: VaultError.invalidInput(sentence), sourceLocation: location) {
            try VaultFileText.text(of: data)
        }
    }

    @Test func onlySmallUTF8TextIsTaken() throws {
        let limit = Data(repeating: 0x61, count: 64 * 1024)
        #expect(try VaultFileText.text(of: limit).utf8.count == 64 * 1024)
        refuses(limit + [0x61], "A file item holds at most 64 KB.")
        // The start of a longer file can end inside a character.
        refuses(limit + [0xC3], "A file item holds at most 64 KB.")
        let notText = "A file item holds text. This file isn’t UTF-8 text."
        refuses(Data([0x61, 0xFF, 0x62]), notText)
        refuses(Data([0x61, 0xC3]), notText)
        refuses(Data([0xFF, 0xFE, 0x61, 0x00]), notText)
        refuses(Data("a\0b".utf8), notText)
        refuses(Data(), "This file is empty.")
        refuses(Data([0xEF, 0xBB, 0xBF]), "This file is empty.")
    }

    @Test func theTextIsTheFilesOwn() throws {
        let text = "{\r\n  \"ü\": \"東京 \u{FFFD}\"\r\n}\n"
        #expect(Array(try VaultFileText.text(of: Data(text.utf8)).utf8) == Array(text.utf8))
        #expect(Array(try VaultFileText.text(of: Data([0xEF, 0xBB, 0xBF]) + Data(text.utf8)).utf8) == Array(text.utf8))
        // Only the first one is a mark.
        #expect(Array(try VaultFileText.text(of: Data("\u{FEFF}\u{FEFF}a".utf8)).utf8) == Array("\u{FEFF}a".utf8))
    }

    @Test func aNameFollowsTheFieldsRules() {
        #expect(VaultFileText.fileName(of: "service-account.json") == "service-account.json")
        #expect(VaultFileText.fileName(of: "a\nb") == nil)
        #expect(VaultFileText.fileName(of: "a\u{7}b") == nil)
        #expect(VaultFileText.fileName(of: " ") == nil)
    }

    @Test func aFileIsReadUpToTheLimit() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "relic-file-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: "key.pem"), link = folder.appending(path: "link.pem")
        let long = folder.appending(path: "long.txt")
        try Data("synthetic\n".utf8).write(to: file)
        try Data(repeating: 0x61, count: 1024 * 1024).write(to: long)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        let read = try VaultFileText(contentsOf: file)
        #expect(read.name == "key.pem")
        #expect(read.text == SecretValue("synthetic\n"))
        #expect(!"\(read)".contains("synthetic"))
        // The name is the one that was chosen.
        #expect(try VaultFileText(contentsOf: link).name == "link.pem")
        #expect(throws: VaultError.invalidInput("A file item holds at most 64 KB.")) {
            try VaultFileText(contentsOf: long)
        }
        for url in [folder, folder.appending(path: "none")] {
            #expect(throws: VaultError.invalidInput("This file can’t be read.")) {
                try VaultFileText(contentsOf: url)
            }
        }
    }
}

@MainActor
@Suite("Vault store: fields of an item")
struct VaultStoreFieldTests {
    private func opened(_ fields: [String], links: [VaultLink] = [],
                        isLoaded: Bool = true) async -> (VaultStore, MockVaultClient) {
        let item = VaultItem(id: "itm_db", name: "DB", kind: "database", revision: 2,
                             updatedAt: Date(timeIntervalSince1970: 0), linkCount: 0)
        let client = MockVaultClient(items: [item])
        await client.setDetail(VaultItemDetail(id: "itm_db", revision: 2, fields: fields, links: links))
        let clock = TestClock()
        let store = VaultStore(makeClient: { client }, authenticator: MockAuthenticator(),
                               requiresAuthentication: { false }, now: { clock.now })
        await store.unlock()
        if isLoaded { await store.loadDetail(for: "itm_db") }
        return (store, client)
    }

    @Test func anUpdateKnowsTheItemsFields() async throws {
        let (store, client) = await opened(["host", "port", "expires_at"])
        await #expect(throws: VaultError.invalidInput("A database needs a connection URL or a host.")) {
            try await store.update("itm_db", with: VaultItemChange(removed: ["host"]))
        }
        #expect(await client.changes.isEmpty)
        let change = VaultItemChange(fields: ["url": SecretValue("postgres://h")], removed: ["host"])
        try await store.update("itm_db", with: change)
        #expect(await client.changes == [#"update itm_db 2 - ["url"] without ["host"]"#])
        #expect(await client.showCalls == ["itm_db", "itm_db"])
    }

    @Test func withoutTheDetailTheCLIDecides() async throws {
        let (store, client) = await opened(["host"], isLoaded: false)
        try await store.update("itm_db", with: VaultItemChange(removed: ["host"]))
        #expect(await client.changes == [#"update itm_db 2 - [] without ["host"]"#])
    }

    @Test func aLinkedFieldStays() async throws {
        let link = VaultLink(projectId: "prj_1", environmentId: "env_1", environment: "dev", variable: "HOST",
                             field: "host")
        let (store, client) = await opened(["url", "host"], links: [link])
        let sentence = "A host that is linked can’t be removed. Unlink it on the item’s page first."
        await #expect(throws: VaultError.invalidInput(sentence)) {
            try await store.update("itm_db", with: VaultItemChange(removed: ["host"]))
        }
        #expect(await client.changes.isEmpty)
        try await store.update("itm_db", with: VaultItemChange(fields: ["host": SecretValue("h2")]))
        #expect(await client.changes.count == 1)
    }
}
