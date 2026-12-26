import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Vault sections")
struct VaultSectionTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func standardKindsAlwaysShowAndOthersOnlyWhenPresent() {
        #expect(VaultSection.kinds(in: []) == [.kind("api"), .kind("login"), .kind("secret")])
        let items = [
            Fixtures.item("1", "Note", kind: "note"), Fixtures.item("2", "Wallet", kind: "wallet"),
            Fixtures.item("3", "DB", kind: "database"), Fixtures.item("4", "Card", kind: "card"),
            Fixtures.item("5", "SSH", kind: "ssh"), Fixtures.item("6", "DB 2", kind: "database"),
        ]
        #expect(VaultSection.kinds(in: items) == [
            .kind("api"), .kind("login"), .kind("secret"), .kind("database"), .kind("ssh"), .kind("note"),
            .kind("card"), .kind("wallet"),
        ])
    }

    @Test func titlesSymbolsAndIdentifiers() {
        #expect(VaultSection.all.title == "All Items")
        #expect(VaultSection.review.title == "Review")
        let kinds = ["api", "login", "secret", "database", "ssh", "certificate", "file", "note", "wallet"]
        #expect(kinds.map { VaultSection.kind($0).title } == [
            "API Keys", "Logins", "Secrets", "Databases", "SSH Keys", "Certificates", "Files", "Notes", "Wallet",
        ])
        #expect(VaultSection.kind("api").symbolName == CredentialKind.api.symbolName)
        #expect(VaultSection.kind("ssh").symbolName == Fixtures.item("1", "SSH", kind: "ssh").symbolName)
        #expect(VaultSection.kind("review").id != VaultSection.review.id)
    }

    @Test func containsMatchesKindAndReview() {
        let login = Fixtures.item("1", "GitHub", kind: "login")
        #expect(VaultSection.all.contains(login, at: now))
        #expect(VaultSection.kind("login").contains(login, at: now))
        #expect(!VaultSection.kind("api").contains(login, at: now))
        #expect(!VaultSection.review.contains(login, at: now))
        let expired = Fixtures.expiring("2", "Old", at: now.addingTimeInterval(-1))
        #expect(VaultSection.review.contains(expired, at: now))
        #expect(!VaultSection.review.contains(expired, at: now.addingTimeInterval(-90 * 86_400)))
    }
}

@Suite("Vault browser")
struct VaultBrowserTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let items = [
        Fixtures.item("b", "Key 10", updated: 3_000),
        Fixtures.item("a", "key 2", updated: 1_000),
        Fixtures.item("d", "Alpha", kind: "login", updated: 2_000),
        Fixtures.item("c", "Alpha", kind: "secret", updated: 2_000),
    ]

    private func ids(_ section: VaultSection, _ query: String, _ sort: VaultSort) -> [String] {
        VaultBrowser.items(in: items, of: section, matching: query, sortedBy: sort, now: now).map(\.id)
    }

    @Test func sortsByNameOrDate() {
        #expect(ids(.all, "", .name) == ["c", "d", "a", "b"])
        #expect(ids(.all, "  ", .updated) == ["b", "c", "d", "a"])
    }

    @Test func filtersBySection() {
        #expect(ids(.kind("login"), "", .name) == ["d"])
        #expect(ids(.kind("api"), "", .updated) == ["b", "a"])
        #expect(ids(.kind("api"), "alpha", .name).isEmpty)
        #expect(ids(.review, "", .name).isEmpty)
    }

    @Test func searchRanksByMatchThenSort() {
        let named = [
            Fixtures.item("prefix-old", "Stripe live", updated: 1_000),
            Fixtures.item("word", "Aardvark Stripe", updated: 9_000),
            Fixtures.item("prefix-new", "Stripe test", updated: 2_000),
            Fixtures.item("exact", "stripe", updated: 500),
        ]
        func search(_ sort: VaultSort) -> [String] {
            VaultBrowser.items(in: named, of: .all, matching: "stripe", sortedBy: sort, now: now).map(\.id)
        }
        #expect(search(.name) == ["exact", "prefix-old", "prefix-new", "word"])
        #expect(search(.updated) == ["exact", "prefix-new", "prefix-old", "word"])
    }

    @Test func reviewPutsTheEarliestExpiryFirst() {
        let day: Double = 86_400
        let expiring = [
            Fixtures.expiring("soon", "Alpha", at: now.addingTimeInterval(5 * day)),
            Fixtures.expiring("later", "Beta", at: now.addingTimeInterval(90 * day)),
            Fixtures.expiring("expired", "Zulu", at: now.addingTimeInterval(-day)),
            Fixtures.expiring("unreadable", "Cert", kind: "certificate", at: nil, certificateUnreadable: true),
            Fixtures.expiring("undated", "None", at: nil),
        ]
        for sort in VaultSort.allCases {
            let shown = VaultBrowser.items(in: expiring, of: .review, matching: "", sortedBy: sort, now: now)
            #expect(shown.map(\.id) == ["expired", "soon", "unreadable"])
        }
        #expect(VaultBrowser.reviewCount(in: expiring, at: now) == 3)
        #expect(VaultBrowser.reviewCount(in: [], at: now) == 0)
    }
}

@Suite("Vault detail decoding")
struct VaultDetailDecoderTests {
    private func show(id: String = "x", revision: String = "1", fields: String = #"["value"]"#,
                      links: String = "[]", extra: String = "") -> Data {
        let head = #"{"id":"\#(id)","name":"n","kind":"api","revision":\#(revision),"updatedAt":0,"linkCount":0,"#
        let tail = #""fields":\#(fields),"links":\#(links)\#(extra)}"#
        return Data((head + tail).utf8)
    }

    private func link(project: String = "p", environment: String = "dev", place: String = "",
                      variable: String = "API_KEY", field: String = "value") -> String {
        #"[{"projectId":"\#(project)","environmentId":"e","environment":"\#(environment)",\#(place)"as":"\#(variable)","field":"\#(field)","override":false}]"#
    }

    @Test func decodesDocumentedShape() throws {
        let detail = try VaultDetailDecoder.decode(Fixtures.showJSON, expecting: "itm_a1")
        #expect(detail == VaultItemDetail(
            id: "itm_a1", revision: 3, fields: ["value", "key_id", "expires_at"],
            links: [
                VaultLink(projectId: "prj_1", environmentId: "env_1", environment: "development",
                          folder: "Web app", variable: "STRIPE_KEY", field: "value"),
                VaultLink(projectId: "prj_2", environmentId: "env_2", environment: "dev", profile: "server",
                          variable: "STRIPE_KEY_ID", field: "key_id", overridesExisting: true),
            ]
        ))
    }

    @Test func dropsValueLikeKeys() throws {
        let data = show(extra: #","value":"synthetic-should-not-surface","secrets":{"value":"synthetic-should-not-surface"}"#)
        let detail = try VaultDetailDecoder.decode(data, expecting: "x")
        #expect(detail.fields == ["value"])
        #expect(!String(describing: detail).contains("synthetic-should-not-surface"))
    }

    @Test func rejectsMalformedDocuments() {
        let documents = [
            Data("not json".utf8), Data("[]".utf8), show(revision: #""1""#),
            show(fields: #"{"value":"synthetic"}"#), show(links: "{}"), show(links: #"[{"projectId":"p"}]"#),
        ]
        for data in documents {
            #expect(throws: VaultListDecodingError.malformed) {
                _ = try VaultDetailDecoder.decode(data, expecting: "x")
            }
        }
    }

    @Test func rejectsInvalidFields() {
        let long = String(repeating: "a", count: 129)
        let cases: [(Data, String)] = [
            (show(id: "other"), "id"),
            (show(revision: "-1"), "revision"),
            (show(revision: "1.5"), "revision"),
            (show(fields: #"["Value"]"#), "fields"),
            (show(fields: #"["sk_live with spaces"]"#), "fields"),
            (show(fields: #"["1st"]"#), "fields"),
            (show(fields: #"["\#(String(repeating: "a", count: 33))"]"#), "fields"),
            (show(links: link(project: "a/b")), "projectId"),
            (show(links: link(environment: "")), "environment"),
            (show(links: link(environment: long)), "environment"),
            (show(links: link(environment: #"dev\n"#)), "environment"),
            (show(links: link(environment: #"\u202E"#)), "environment"),
            (show(links: link(place: #""folder":"a/b","#)), "folder"),
            (show(links: link(place: #""folder":" ","#)), "folder"),
            (show(links: link(place: #""profile":"\#(long)","#)), "profile"),
            (show(links: link(place: #""profile":"a","folder":"b","#)), "folder"),
            (show(links: link(field: "Not a field")), "field"),
            (show(links: link(variable: "1KEY")), "as"),
            (show(links: link(variable: "MY-KEY")), "as"),
            (show(links: link(variable: long)), "as"),
        ]
        for (data, field) in cases {
            #expect(throws: VaultListDecodingError.invalidField(field)) {
                _ = try VaultDetailDecoder.decode(data, expecting: "x")
            }
        }
    }

    @Test func acceptsTheLongestFieldName() throws {
        let longest = String(repeating: "a", count: 32)
        let detail = try VaultDetailDecoder.decode(show(fields: #"["\#(longest)"]"#), expecting: "x")
        #expect(detail.fields == [longest])
    }

    @Test func rejectsAnInvalidReferenceEvenWhenItMatches() {
        #expect(throws: VaultListDecodingError.invalidField("id")) {
            _ = try VaultDetailDecoder.decode(show(id: "a b"), expecting: "a b")
        }
    }

    @Test func enforcesSizeAndCountLimits() {
        #expect(throws: VaultListDecodingError.tooLarge) {
            _ = try VaultDetailDecoder.decode(Fixtures.showJSON, expecting: "itm_a1", maxBytes: 10)
        }
        let fields = (0...VaultDetailDecoder.maxFields).map { "\"f\($0)\"" }.joined(separator: ",")
        #expect(throws: VaultListDecodingError.tooManyItems) {
            _ = try VaultDetailDecoder.decode(show(fields: "[" + fields + "]"), expecting: "x")
        }
        let one = String(link().dropFirst().dropLast())
        let links = Array(repeating: one, count: VaultDetailDecoder.maxLinks + 1).joined(separator: ",")
        #expect(throws: VaultListDecodingError.tooManyItems) {
            _ = try VaultDetailDecoder.decode(show(links: "[" + links + "]"), expecting: "x")
        }
    }

    @Test func neutralizesSpoofingCharactersInPlaceNames() throws {
        let data = show(links: link(place: #""folder":"a\u202Eb","#))
        let detail = try VaultDetailDecoder.decode(data, expecting: "x")
        #expect(detail.links.first?.folder == "a b")
    }
}
