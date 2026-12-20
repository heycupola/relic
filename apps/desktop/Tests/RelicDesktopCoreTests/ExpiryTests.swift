import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Vault expiration")
struct ExpiryTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let day: Double = 86_400

    @Test func matchesCLIWindowExactlyAsTimePasses() {
        let expiry = VaultExpiry(date: now.addingTimeInterval(30 * day))
        #expect(expiry.status(at: now.addingTimeInterval(-1)) == .later)
        #expect(expiry.status(at: now) == .dueSoon)
        #expect(expiry.status(at: now.addingTimeInterval(30 * day - 1)) == .dueSoon)
        #expect(expiry.status(at: now.addingTimeInterval(30 * day)) == .expired)
        #expect(VaultExpiry(date: nil).status(at: now) == .undated)
    }

    @Test func unknownCertificateDatesAreNotPresentedAsHealthy() {
        let future = VaultExpiry(date: now.addingTimeInterval(60 * day), certificateUnreadable: true)
        #expect(future.status(at: now) == .unreadable)
        #expect(future.status(at: now).needsReview)
        #expect(VaultExpiry(date: nil, certificateUnreadable: true).status(at: now).needsReview)
        #expect(VaultExpiry(date: now, certificateUnreadable: true).status(at: now) == .expired)
    }

    @Test func decodesTheOptInListAndIgnoresExtraValues() throws {
        let data = Data("""
            [
              {"id":"test","name":"Demo","kind":"login","revision":1,"updatedAt":1,"linkCount":2,
               "expiresAt":"2100-01-01T00:00:00.000Z","certificateUnreadable":false,
               "fields":{"password":"synthetic-not-metadata"}},
              {"id":"cert","name":"Test TLS","kind":"certificate","revision":1,"updatedAt":1,"linkCount":0,
               "expiresAt":null,"certificateUnreadable":true},
              {"id":"note","name":"Handbook","kind":"note","revision":1,"updatedAt":1,"linkCount":0,
               "expiresAt":null,"certificateUnreadable":false}
            ]
            """.utf8)
        let items = try VaultListDecoder.decode(data)
        #expect(items[0].expiry?.date == Date(timeIntervalSince1970: 4_102_444_800))
        #expect(items[1].expiry?.status(at: now) == .unreadable)
        #expect(items[2].expiry?.status(at: now) == .undated)
        #expect(!String(describing: items).contains("synthetic-not-metadata"))
    }

    @Test(arguments: ["2030-02-30T00:00:00.000Z", "2030-01-01", "invalid", ""])
    func malformedDatesFailInsteadOfLookingUndated(_ text: String) {
        let data = Data("""
            [{"id":"test","name":"Demo","kind":"secret","revision":1,"updatedAt":1,"linkCount":0,
              "expiresAt":"\(text)","certificateUnreadable":false}]
            """.utf8)
        #expect(throws: VaultListDecodingError.invalidField("expiresAt")) { try VaultListDecoder.decode(data) }
    }

    @Test func reviewCombinesSearchAndKindWithoutChangingDefaultOrder() {
        func item(_ id: String, _ kind: String, _ offset: Double?) -> VaultItem {
            VaultItem(id: id, name: "Test \(id)", kind: kind, revision: 1, updatedAt: now,
                      linkCount: 0, expiry: VaultExpiry(date: offset.map { now.addingTimeInterval($0 * day) }))
        }
        let items = [
            item("next", "api", 2), item("old", "login", -1), item("later", "api", 40),
            item("none", "api", nil), item("soon", "api", 1),
        ]
        #expect(VaultSearch.results(for: "", in: items).count == 5)
        #expect(VaultSearch.results(for: "", in: items, reviewAt: now).map(\.id) == ["old", "soon", "next"])
        #expect(VaultSearch.results(for: "test", in: items, kind: .api, reviewAt: now).map(\.id) == ["soon", "next"])
        #expect(VaultSearch.results(for: "later", in: items, reviewAt: now).isEmpty)
        #expect(VaultSearch.results(for: "later", in: items, reviewAt: now.addingTimeInterval(10 * day)).count == 1)
    }

    @Test func singleWriteCarriesTheDateOnlyWhenSelected() throws {
        let future = Date(timeIntervalSince1970: 4_102_444_800)
        for item in [NewCredential.api(name: "API", value: "fixture", expiresAt: future),
                     .secret(name: "Secret", value: "fixture", expiresAt: future)] {
            let json = try #require(try JSONSerialization.jsonObject(with: item.stdinPayload()) as? [String: Any])
            #expect((json["fields"] as? [String: String])?["expires_at"] == "2100-01-01T00:00:00.000Z")
        }
        let stale = NewCredential.secret(name: "Past", value: "fixture", expiresAt: .distantPast)
        #expect(throws: VaultError.invalidInput("Choose a future expiration date.")) {
            try stale.stdinPayload()
        }
    }
}
