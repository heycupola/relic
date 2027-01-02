import Darwin
import Foundation
import Testing
@testable import RelicDesktopCore

enum ConsentFixtures {
    static let token = String(repeating: "0123456789abcdef", count: 4)
    static let id = String(repeating: "0123456789abcdef", count: 2)
    static let ticket = String(repeating: "fedcba9876543210", count: 4)
    static let revealText = #"{"kind":"vault.reveal","itemId":"11111111-1111-4111-8111-111111111111","field":"password","revision":3}"#
    static let reveal = ConsentAction.vaultReveal(
        .init(itemId: "11111111-1111-4111-8111-111111111111", field: "password", revision: 3))

    /// One action of each kind, as the CLI prints it.
    static let texts: [String] = [
        revealText,
        #"{"kind":"access.approve","requestId":"acc_1","requestKind":"protected_read","projectId":"prj_1","projectName":"Shop","requesterId":"usr_1","requesterEmail":"alice@example.test","requesterName":null,"recipientKeyFingerprint":"ab12","environmentId":"env_1","environment":"Production","folderId":null,"folder":null,"requestedEnvironment":"production","requestedFolder":null,"keys":["A","B"],"allKeys":false,"durationMs":1800000,"reason":null,"projectKeyVersion":2,"approverId":"usr_2"}"#,
        #"{"kind":"env.share","shareId":null,"projectId":"prj_1","projectName":"Shop","environmentId":"env_1","environment":"Production","ownerId":"usr_2","ownerEmail":"sam@example.test","recipientId":"usr_1","recipientEmail":"alice@example.test","recipientFingerprint":"ab12","revision":0,"sourceDigest":"cd34","entries":[{"folder":null,"key":"TOKEN"},{"folder":"db","key":"URL"}]}"#,
        #"{"kind":"env.refresh","shareId":"shr_1","projectId":"prj_1","projectName":"Shop","environmentId":"env_1","environment":"Production","ownerId":"usr_2","ownerEmail":"sam@example.test","recipientId":"usr_1","recipientEmail":"alice@example.test","recipientFingerprint":"ab12","revision":4,"sourceDigest":"cd34","entries":[]}"#,
        #"{"kind":"vault.link","itemId":"itm_1","revision":3,"field":"password","as":"GITHUB_TOKEN","projectId":"prj_1","projectName":"Shop","environmentId":"env_1","environment":"development","profile":null,"folder":null,"override":false}"#,
        #"{"kind":"member.add","projectId":"prj_1","projectName":"Shop","email":"alice@example.test","role":"viewer","organizationAccess":null,"recipientKeyFingerprint":"ab12"}"#,
        #"{"kind":"access.unprotect","projectId":"prj_1","projectName":"Shop","environmentId":"env_1","environment":"Production"}"#,
        #"{"kind":"access.override","projectId":"prj_1","projectName":"Shop","environmentId":"env_1","environment":"Production","folderId":"fld_1","folder":"api","keys":["A","B"],"allKeys":false,"durationMs":1800000,"reason":"INC-123 hotfix"}"#,
        #"{"kind":"org.approve","organizationId":"org_1","organizationName":"Acme","projects":[{"projectId":"prj_1","projectName":"Shop","keyVersion":2,"members":[{"userId":"usr_1","email":"bob@example.test","name":"Bob","keyFingerprint":"ab12"}]}]}"#,
        #"{"kind":"recovery.create","accountId":"usr_1","email":"sam@example.test","keyFingerprint":"ab12","replacesCreatedAt":1700000000000}"#,
        #"{"kind":"recovery.remove","accountId":"usr_1","email":"sam@example.test","createdAt":1700000000000,"passkeys":2}"#,
        #"{"kind":"password.reset","accountId":"usr_1","email":"sam@example.test","keyFingerprint":"ab12"}"#,
        #"{"kind":"device-approve","accountId":"usr_1","email":"sam@example.test","requestId":"req_1","deviceName":"Studio Mac","code":"7KQ2-9XHT-4BDM"}"#,
    ]

    /// The fields that can be null, by kind.
    static let optional: [String: Set<String>] = [
        "access.approve": ["requesterName", "folderId", "folder", "requestedFolder", "reason"],
        "env.share": ["shareId"], "env.refresh": [],
        "vault.link": ["profile", "folder"], "member.add": ["organizationAccess"],
        "recovery.create": ["replacesCreatedAt"],
    ]

    static func object(_ text: String) -> [String: Any] {
        try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
    }

    static func text(_ object: [String: Any]) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    static func changing(_ text: String, _ changes: [String: Any]) -> String {
        self.text(object(text).merging(changes) { $1 })
    }

    /// The action of `texts[index]` with other fields.
    static func action(_ index: Int, _ changes: [String: Any] = [:]) -> ConsentAction {
        try! ConsentAction(text: changing(texts[index], changes))
    }

    static func approval(requestId: String = "acc_1", durationMs: Int = 1_800_000) -> ConsentAction.AccessApprove {
        let text = changing(texts[1], ["requestId": requestId, "durationMs": durationMs])
        guard case .accessApprove(let request) = try! ConsentAction(text: text) else { fatalError() }
        return request
    }

    static func line(action: String = revealText, ticket: String = ticket, id: String = id, token: String = token,
                     changes: [String: Any] = [:]) -> Data {
        let auth = ConsentCrypto.auth(token: token, id: id, action: action, ticket: ticket)
        let object: [String: Any] = ["v": 2, "type": "consent", "id": id, "action": action, "ticket": ticket, "auth": auth]
        return Data(text(object.merging(changes) { $1 }).utf8)
    }
}

@Suite("Consent messages")
struct ConsentProtocolTests {
    typealias Fixtures = ConsentFixtures

    /// The vector of the CLI's own test, `desktop-consent.test.ts`.
    @Test func matchesTheTestVector() {
        #expect(ConsentCrypto.digest(Fixtures.revealText) == "a2b6d69522f46dfd49c8cc5d2e544ca772859398037068e1488e505021673c5f")
        #expect(ConsentCrypto.digest(Fixtures.ticket) == "7b9d07f2404b102b3c62fede026097c5ab81668f18414abd8ea560cecb008006")
        #expect(ConsentCrypto.auth(token: Fixtures.token, id: Fixtures.id, action: Fixtures.revealText, ticket: Fixtures.ticket)
            == "53279a689339e4ca18cae414752548af3d60fb5b847554945b0f89c399ef9904")
        for (decision, mac) in [
            (ConsentDecision.approve, "36b9f52ef57f48b245d5914f90e380c8cf95f97558fb74daf345916b727c5b48"),
            (.changed, "4d523eb3a095031939258b06561d8eb138003c8e8b56b8145d9213d03f4f818e"),
            (.ticketRejected, "f0191929451748f7c4405c348ac10eebd42c4afeb3511999fe7b1bbaef3e7609"),
        ] {
            #expect(ConsentCrypto.mac(token: Fixtures.token, id: Fixtures.id, action: Fixtures.revealText,
                                      decision: decision.rawValue) == mac)
        }
    }

    @Test func theAnswerHasTheFieldsOfTheProtocol() throws {
        let request = try #require(ConsentWireRequest(line: Fixtures.line()))
        #expect(ConsentDecision.allCases.map(\.rawValue)
            == ["approve", "ticket-rejected", "changed", "unsupported", "invalid", "busy"])
        for decision in ConsentDecision.allCases {
            let response = ConsentWireResponse(to: request, decision: decision, token: Fixtures.token)
            let json = Fixtures.object(String(decoding: try JSONEncoder().encode(response), as: UTF8.self))
            #expect(Set(json.keys) == ["v", "type", "id", "decision", "mac"])
            #expect(json["v"] as? Int == 2)
            #expect(json["type"] as? String == "consent-decision")
            #expect(json["id"] as? String == Fixtures.id)
            #expect(json["decision"] as? String == decision.rawValue)
            #expect(json["mac"] as? String == ConsentCrypto.mac(token: Fixtures.token, id: Fixtures.id,
                                                                action: Fixtures.revealText, decision: decision.rawValue))
        }
    }

    @Test func theLineIsDecodedStrictly() throws {
        let request = try #require(ConsentWireRequest(line: Fixtures.line()))
        #expect(request.action == Fixtures.revealText)
        #expect(request.isAuthentic(token: Fixtures.token))
        #expect(!request.isAuthentic(token: Fixtures.ticket))

        for field in ["v", "type", "id", "action", "ticket", "auth"] {
            var object = Fixtures.object(String(decoding: Fixtures.line(), as: UTF8.self))
            object[field] = nil
            #expect(ConsentWireRequest(line: Data(Fixtures.text(object).utf8)) == nil, "without \(field)")
            object[field] = NSNull()
            #expect(ConsentWireRequest(line: Data(Fixtures.text(object).utf8)) == nil, "null \(field)")
        }
        let wrong: [[String: Any]] = [
            ["v": 1], ["v": "2"], ["v": 3], ["type": "approval"], ["type": 1], ["extra": true], ["extra": NSNull()],
            ["id": String(repeating: "A", count: 32)], ["id": String(repeating: "a", count: 31)], ["id": 5],
            ["action": Fixtures.object(Fixtures.revealText)], ["action": 1],
            ["ticket": Fixtures.ticket.uppercased()], ["ticket": Fixtures.ticket + "0"], ["ticket": ""],
            ["auth": Fixtures.ticket.uppercased()], ["auth": "0"],
        ]
        for changes in wrong {
            #expect(ConsentWireRequest(line: Fixtures.line(changes: changes)) == nil, "\(changes)")
        }
        for text in ["", "null", "[]", "{", "\"x\""] { #expect(ConsentWireRequest(line: Data(text.utf8)) == nil) }
    }

    @Test func authCoversEveryPart() throws {
        for changes in [["id": String(repeating: "ab", count: 16)], ["action": "{}"],
                        ["ticket": String(repeating: "ab", count: 32)], ["auth": String(repeating: "00", count: 32)]] {
            let request = try #require(ConsentWireRequest(line: Fixtures.line(changes: changes)))
            #expect(!request.isAuthentic(token: Fixtures.token), "\(changes)")
        }
    }
}

@Suite("Consent actions")
struct ConsentActionTests {
    typealias Fixtures = ConsentFixtures

    @Test func knowsTheThirteenKinds() throws {
        let kinds = Fixtures.texts.map { Fixtures.object($0)["kind"] as? String }
        #expect(Set(kinds) == Set(ConsentAction.Kind.allCases.map(\.rawValue)))
        #expect(kinds.count == 13)
    }

    @Test(arguments: Fixtures.texts)
    func readsEveryField(_ text: String) throws {
        let action = try ConsentAction(text: text)
        // Written again it is the same document, with null where a field is empty.
        let object = Fixtures.object(text)
        var written = Fixtures.object(String(decoding: try JSONEncoder().encode(action), as: UTF8.self))
        for (name, value) in object where value is NSNull && written[name] == nil { written[name] = NSNull() }
        if var entries = written["entries"] as? [[String: Any]] {
            for index in entries.indices where entries[index]["folder"] == nil { entries[index]["folder"] = NSNull() }
            written["entries"] = entries
        }
        #expect(NSDictionary(dictionary: written).isEqual(NSDictionary(dictionary: object)))
        #expect(try ConsentAction(review: Data(#"{"action":\#(text)}"#.utf8)) == action)
        #expect(try ConsentAction(review: Data(#"{"later":[1],"action":\#(text)}"#.utf8)) == action)
    }

    @Test(arguments: Fixtures.texts)
    func refusesEveryMissingExtraAndWronglyTypedField(_ text: String) throws {
        let object = Fixtures.object(text)
        let kind = try #require(object["kind"] as? String)
        func isInvalid(_ changed: [String: Any]) -> Bool {
            do { _ = try ConsentAction(text: Fixtures.text(changed)); return false } catch { return error == .invalid }
        }
        #expect(isInvalid(object.merging(["later": 1]) { $1 }))
        #expect(isInvalid(object.merging(["later": NSNull()]) { $1 }))
        for name in object.keys {
            var changed = object
            changed[name] = nil
            // Only the approver may be missing: CLI 0.17.0 doesn't name one.
            #expect(isInvalid(changed) == (name != "approverId"), "\(kind) without \(name)")
            changed[name] = ["x": 1]
            #expect(isInvalid(changed), "\(kind) with an object as \(name)")
            guard name != "kind" else { continue }
            let mayBeNull = Fixtures.optional[kind]?.contains(name) == true
            changed[name] = NSNull()
            #expect(isInvalid(changed) != mayBeNull, "\(kind) with null as \(name)")
            // Another JSON type than the field's own.
            let isText = object[name] is String || (mayBeNull && !(object[name] is Int))
            changed[name] = isText ? 5 as Any : "5" as Any
            #expect(isInvalid(changed), "\(kind) with a wrong type of \(name)")
            if ["revision", "durationMs", "projectKeyVersion", "createdAt", "passkeys", "replacesCreatedAt"].contains(name) {
                changed[name] = 1.5
                #expect(isInvalid(changed), "\(kind) with a fraction as \(name)")
                changed[name] = true
                #expect(isInvalid(changed), "\(kind) with a boolean as \(name)")
            }
        }
    }

    @Test func refusesWhatTheNotesRuleOut() {
        let (approve, share, refresh, member) = (Fixtures.texts[1], Fixtures.texts[2], Fixtures.texts[3], Fixtures.texts[5])
        for text in [
            Fixtures.changing(approve, ["requestKind": "other"]), Fixtures.changing(approve, ["keys": ["A", 1]]),
            Fixtures.changing(member, ["role": "admin"]), Fixtures.changing(member, ["organizationAccess": "admin"]),
            // A folder has an ID and a name, the root has neither.
            Fixtures.changing(Fixtures.texts[7], ["folderId": NSNull()]), Fixtures.changing(Fixtures.texts[7], ["folder": NSNull()]),
            Fixtures.changing(share, ["shareId": "shr_1"]), Fixtures.changing(refresh, ["shareId": NSNull()]),
            Fixtures.changing(share, ["entries": [["key": "A"]]]),
            Fixtures.changing(share, ["entries": [["folder": NSNull(), "key": "A", "later": 1]]]),
            Fixtures.changing(share, ["entries": [["folder": NSNull(), "key": 1]]]),
        ] {
            #expect(throws: ConsentActionError.invalid) { try ConsentAction(text: text) }
        }
    }

    @Test func tellsAnUnknownKindFromABrokenOne() {
        for text in [#"{"kind":"vault.delete","itemId":"x"}"#, #"{"kind":""}"#, #"{"kind":"Vault.reveal"}"#] {
            #expect(throws: ConsentActionError.unknownKind) { try ConsentAction(text: text) }
            #expect(throws: ConsentActionError.unknownKind) { try ConsentAction(review: Data(#"{"action":\#(text)}"#.utf8)) }
        }
        for text in ["", "{", "[]", "null", "{}", #"{"kind":1}"#, #"{"itemId":"x"}"#] {
            #expect(throws: ConsentActionError.invalid) { try ConsentAction(text: text) }
        }
        // In the review the action is an object, in the message it is text.
        let quoted = Fixtures.text(["action": Fixtures.revealText])
        for text in [quoted, Fixtures.revealText, #"{"action":null}"#, "{}"] {
            #expect(throws: ConsentActionError.invalid) { try ConsentAction(review: Data(text.utf8)) }
        }
    }

    @Test(arguments: Fixtures.texts)
    func aDifferenceInAnyFieldIsADifference(_ text: String) throws {
        let action = try ConsentAction(text: text), object = Fixtures.object(text)
        #expect(try ConsentAction(text: Fixtures.text(object)) == action)
        for (name, value) in object where name != "kind" && name != "shareId" {
            let other: Any = switch (name, value) {
            case ("requestKind", _): "secrets"
            case ("role", _): "editor"
            case ("organizationAccess", _): "viewer"
            case ("allKeys", _), ("override", _): true
            case ("keys", _): ["B", "A"]
            case ("entries", _): [["folder": "db", "key": "TOKEN"]]
            case ("projects", _): [Any]()
            case (_, let number as Int): number + 1
            case (_, let text as String): text + " "
            default: "x"
            }
            #expect(try ConsentAction(text: Fixtures.changing(text, [name: other])) != action, "\(name)")
        }
    }

    @Test func readsWhatTheNotesAllow() throws {
        let root = Fixtures.changing(Fixtures.texts[7], ["folderId": NSNull(), "folder": NSNull()])
        guard case .accessOverride(let override) = try ConsentAction(text: root) else { Issue.record("not an override"); return }
        #expect(override.folderId == nil && override.folder == nil)
        for access in ["none", "viewer", "editor"] {
            guard case .memberAdd(let member) = try ConsentAction(text: Fixtures.changing(Fixtures.texts[5], ["organizationAccess": access]))
            else { Issue.record("not a member"); return }
            #expect(member.organizationAccess?.rawValue == access)
        }
    }

    /// The action has a list of projects, and each of them a list of members.
    @Test func everyLevelOfAnOrganizationsApprovalIsStrict() throws {
        let text = Fixtures.texts[8], object = Fixtures.object(text)
        let project = try #require((object["projects"] as? [[String: Any]])?.first)
        let member = try #require((project["members"] as? [[String: Any]])?.first)
        let levels: [(name: String, fields: [String: Any], put: ([String: Any]) -> [String: Any])] = [
            ("project", project, { object.merging(["projects": [$0]]) { $1 } }),
            ("member", member, { object.merging(["projects": [project.merging(["members": [$0]]) { $1 }]]) { $1 } }),
        ]
        for (level, fields, put) in levels {
            func isInvalid(_ changed: [String: Any]) -> Bool {
                do { _ = try ConsentAction(text: Fixtures.text(put(changed))); return false } catch { return error == .invalid }
            }
            #expect(!isInvalid(fields))
            #expect(isInvalid(fields.merging(["later": 1]) { $1 }), "\(level)")
            #expect(isInvalid(fields.merging(["later": NSNull()]) { $1 }), "\(level)")
            for name in fields.keys {
                var changed = fields
                changed[name] = nil
                #expect(isInvalid(changed), "\(level) without \(name)")
                for wrong in [NSNull(), ["x": 1], fields[name] is String ? 5 : "5"] as [Any] {
                    changed[name] = wrong
                    #expect(isInvalid(changed), "\(level) with \(wrong) as \(name)")
                }
            }
        }
        for version in [1.5, true] as [Any] {
            let changed = object.merging(["projects": [project.merging(["keyVersion": version]) { $1 }]]) { $1 }
            #expect(throws: ConsentActionError.invalid) { try ConsentAction(text: Fixtures.text(changed)) }
        }
        // Nobody can get a key now. The CLI says that with an empty list.
        #expect(throws: Never.self) { try ConsentAction(text: Fixtures.changing(text, ["projects": [Any]()])) }
    }

    @Test func aDifferenceInsideAnOrganizationsApprovalIsADifference() throws {
        func member(_ changes: [String: Any] = [:]) -> [String: Any] {
            ["userId": "usr_1", "email": "bob@example.test", "name": "Jos\u{E9}", "keyFingerprint": "ab12"].merging(changes) { $1 }
        }
        func project(_ members: [[String: Any]], _ changes: [String: Any] = [:]) -> [String: Any] {
            ["projectId": "prj_1", "projectName": "Shop", "keyVersion": 2, "members": members].merging(changes) { $1 }
        }
        func action(_ projects: [[String: Any]]) throws -> ConsentAction {
            try ConsentAction(text: Fixtures.changing(Fixtures.texts[8], ["projects": projects]))
        }
        let second = member(["userId": "usr_2", "email": "alice@example.test"]), other = project([member()], ["projectId": "prj_2"])
        let both = try action([project([member(), second]), other])
        #expect(try action([project([member(), second]), other]) == both)
        let others: [(String, [[String: Any]])] = [
            ("a fingerprint", [project([member(["keyFingerprint": "ab13"]), second]), other]),
            ("a user", [project([member(["userId": "usr_3"]), second]), other]),
            ("an email", [project([member(["email": "Bob@example.test"]), second]), other]),
            ("another spelling of a name", [project([member(["name": "Jose\u{301}"]), second]), other]),
            ("a key version", [project([member(), second], ["keyVersion": 3]), other]),
            ("a project's name", [project([member(), second], ["projectName": "shop"]), other]),
            ("a member less", [project([member()]), other]), ("a project less", [project([member(), second])]),
            ("the members' order", [project([second, member()]), other]), ("the projects' order", [other, project([member(), second])]),
        ]
        for (name, projects) in others { #expect(try action(projects) != both, "\(name)") }
    }

    /// CLI 0.17.0 says nothing about who approves, and what it shows is all that it checks.
    @Test func anApprovalOfCLI0170HasNoApprover() throws {
        var object = Fixtures.object(Fixtures.texts[1])
        object["approverId"] = nil
        let old = try ConsentAction(text: Fixtures.text(object)), new = try ConsentAction(text: Fixtures.texts[1])
        guard case .accessApprove(let request) = old, case .accessApprove(let named) = new else { Issue.record("not an approval"); return }
        #expect(request.approverId == nil)
        #expect(named.approverId == "usr_2")
        #expect(old != new)
        #expect(try ConsentAction(text: Fixtures.text(object)) == old)
    }

    @Test func comparesTextByItsBytes() throws {
        let one = Fixtures.changing(Fixtures.texts[6], ["environment": "Caf\u{E9}"])
        let two = Fixtures.changing(Fixtures.texts[6], ["environment": "Cafe\u{301}"])
        #expect("Caf\u{E9}" == "Cafe\u{301}")
        #expect(try ConsentAction(text: one) != ConsentAction(text: two))
        let new = Fixtures.changing(Fixtures.texts[2], ["revision": 4])
        #expect(try ConsentAction(text: Fixtures.changing(new, ["entries": [Any]()])) != ConsentAction(text: Fixtures.texts[3]))
    }
}

/// A clock that only the test moves.
private final class ManualClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value = ContinuousClock.now
    var now: ContinuousClock.Instant { lock.withLock { value } }
    func advance(_ seconds: Double) { lock.withLock { value += .seconds(seconds) } }
}

@Suite("Consent tickets")
struct ConsentTicketsTests {
    typealias Fixtures = ConsentFixtures
    private let clock = ManualClock()

    private func store() -> ConsentTickets { ConsentTickets(now: { [clock] in clock.now }) }

    private func decide(_ store: ConsentTickets, _ ticket: String, _ text: String = Fixtures.revealText,
                        processID: Int32? = 42) -> ConsentDecision {
        store.decide(ticketDigest: ConsentCrypto.digest(ticket), action: text, processID: processID)
    }

    @Test func aTicketWorksOnce() throws {
        let store = store()
        let ticket = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        #expect(ConsentCrypto.isHex(ticket, count: 64))
        #expect(decide(store, ticket) == .approve)
        #expect(decide(store, ticket) == .ticketRejected)
        #expect(store.count == 0)
    }

    @Test func everyTicketIsAnotherOne() {
        let store = store()
        let tickets = (0..<50).compactMap { _ in store.issue(for: Fixtures.reveal, processID: 42, validFor: 60) }
        #expect(Set(tickets).count == 50)
        #expect(ConsentTickets(random: FailingRandom()).issue(for: Fixtures.reveal, processID: 42, validFor: 60) == nil)
    }

    @Test func aRefusalUsesTheTicketToo() throws {
        let changed = Fixtures.changing(Fixtures.revealText, ["revision": 4])
        let cases: [(String, Int32?, ConsentDecision)] = [
            (Fixtures.revealText, 43, .ticketRejected), (Fixtures.revealText, nil, .ticketRejected),
            (#"{"kind":"vault.delete"}"#, 42, .unsupported), (#"{"kind":"vault.reveal"}"#, 42, .invalid),
            ("{", 42, .invalid), (changed, 42, .changed), (Fixtures.texts[6], 42, .changed),
        ]
        for (text, processID, decision) in cases {
            let store = store()
            let ticket = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
            #expect(decide(store, ticket, text, processID: processID) == decision)
            #expect(decide(store, ticket) == .ticketRejected)
        }
        // Without a ticket nothing is said about the action.
        #expect(decide(store(), Fixtures.ticket, "{") == .ticketRejected)
    }

    @Test func aTicketEnds() throws {
        let store = store()
        let first = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        let second = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        clock.advance(59)
        #expect(decide(store, first) == .approve)
        clock.advance(1)
        #expect(decide(store, second) == .ticketRejected)

        _ = store.issue(for: Fixtures.reveal, processID: 42, validFor: 1)
        clock.advance(2)
        _ = store.issue(for: Fixtures.reveal, processID: 42, validFor: 60)
        #expect(store.count == 1)
    }

    @Test func ticketsCanBeTakenBack() throws {
        let store = store()
        let first = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        let second = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        store.remove(ticketDigest: ConsentCrypto.digest(first))
        #expect(decide(store, first) == .ticketRejected)
        #expect(decide(store, second) == .approve)

        let third = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        let round = store.round
        store.removeAll()
        #expect(decide(store, third) == .ticketRejected)
        #expect(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60, in: round) == nil)
        #expect(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60, in: store.round) != nil)
    }

    @Test func oneOfManyThreadsGetsTheTicket() async throws {
        let store = store()
        let ticket = try #require(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60))
        let digest = ConsentCrypto.digest(ticket)
        let approvals = await withTaskGroup(of: ConsentDecision.self) { group in
            for _ in 0..<40 {
                group.addTask { store.decide(ticketDigest: digest, action: Fixtures.revealText, processID: 42) }
            }
            return await group.reduce(into: 0) { count, decision in if decision == .approve { count += 1 } }
        }
        #expect(approvals == 1)
    }

    @Test @MainActor func aLockTakesTheTicketsBack() async {
        let store = store()
        let vault = VaultStore(makeClient: { MockVaultClient() }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        vault.onLock { store.removeAll() }
        await vault.unlock()
        #expect(store.issue(for: Fixtures.reveal, processID: 42, validFor: 60) != nil)
        vault.lock()
        #expect(store.count == 0)
    }
}

/// Over a real socket. The other end is this process, so its tickets are for `getpid()`.
@Suite("Consent over the approval socket")
struct ConsentSocketTests {
    typealias Fixtures = ConsentFixtures

    private final class Running {
        let directory: ShortTempDirectory
        let tickets: ConsentTickets?
        let server: ApprovalSocketServer
        /// Signalled when a person would be asked.
        let asked = DispatchSemaphore(value: 0)
        var token: String { server.currentToken ?? "" }

        init(tickets: ConsentTickets? = ConsentTickets()) throws {
            directory = try ShortTempDirectory()
            self.tickets = tickets
            server = ApprovalSocketServer(configuration: .init(directory: directory.url), tickets: tickets) { [asked] _, responder in
                asked.signal()
                responder.respond(.allowOnce)
            }
            try server.start()
        }

        deinit { server.stop() }

        func issue(_ action: ConsentAction = Fixtures.reveal, processID: Int32 = getpid()) throws -> String {
            try #require(tickets?.issue(for: action, processID: processID, validFor: 60))
        }

        /// The raw answer to one line, nil when the connection is closed without one.
        func answer(to line: Data) throws -> String? {
            let fd = try connectUnix(server.socketPath)
            defer { close(fd) }
            writeAll(fd, line + Data([0x0A]))
            return readLine(fd)
        }

        /// The decision, after its HMAC was checked as the CLI does.
        func decision(action: String = Fixtures.revealText, ticket: String, id: String = Fixtures.id) throws -> String {
            let line = Fixtures.line(action: action, ticket: ticket, id: id, token: token)
            let answer = Fixtures.object(try #require(try answer(to: line)))
            let decision = try #require(answer["decision"] as? String)
            #expect(answer["type"] as? String == "consent-decision")
            #expect(answer["id"] as? String == id)
            #expect(answer["mac"] as? String == ConsentCrypto.mac(token: token, id: id, action: action, decision: decision))
            return decision
        }
    }

    @Test func aTicketIsGoodForOneAnswer() throws {
        let app = try Running()
        let ticket = try app.issue()
        #expect(try app.decision(ticket: ticket) == "approve")
        #expect(try app.decision(ticket: ticket) == "ticket-rejected")
        #expect(app.asked.wait(timeout: .now()) == .timedOut)
    }

    @Test func refusesForEachReason() throws {
        let app = try Running()
        #expect(try app.decision(ticket: Fixtures.ticket) == "ticket-rejected")
        #expect(try app.decision(ticket: try app.issue(processID: getppid())) == "ticket-rejected")
        #expect(try app.decision(action: Fixtures.changing(Fixtures.revealText, ["revision": 4]), ticket: try app.issue()) == "changed")
        #expect(try app.decision(action: #"{"kind":"vault.delete"}"#, ticket: try app.issue()) == "unsupported")
        #expect(try app.decision(action: "{}", ticket: try app.issue()) == "invalid")
        #expect(app.tickets?.count == 0)
        #expect(app.asked.wait(timeout: .now()) == .timedOut)
    }

    @Test func aServerWithoutTicketsSupportsNoConsent() throws {
        #expect(try Running(tickets: nil).decision(ticket: Fixtures.ticket) == "unsupported")
    }

    @Test func aCallerWithoutTheTokenLearnsNothing() throws {
        let app = try Running()
        let ticket = try app.issue()
        #expect(try app.answer(to: Fixtures.line(ticket: ticket)) == nil)
        for changes in [["later": 1], ["id": "x"], ["type": "other"], ["type": "approval"], ["v": 3], ["v": 1]] as [[String: Any]] {
            #expect(try app.answer(to: Fixtures.line(ticket: ticket, token: app.token, changes: changes)) == nil, "\(changes)")
        }
        #expect(try app.answer(to: Data("{}".utf8)) == nil)
        // The ticket was not used by any of these.
        #expect(try app.decision(ticket: ticket) == "approve")
    }

    @Test func anIDIsAnsweredOnceAtATime() throws {
        let app = try Running()
        let ticket = try app.issue()
        #expect(app.server.beginConsent(Fixtures.id))
        #expect(try app.decision(ticket: ticket) == "invalid")
        #expect(app.tickets?.count == 1)
        #expect(try app.decision(ticket: ticket, id: String(repeating: "ab", count: 16)) == "approve")
        app.server.endConsent(Fixtures.id)
        #expect(try app.decision(ticket: try app.issue()) == "approve")
    }

    @Test func aConsentLineCanHaveOneMebibyte() throws {
        let app = try Running()
        let entries = (0..<1_024).map { ["folder": NSNull(), "key": "KEY_\($0)"] as [String: Any] }
        let text = Fixtures.changing(Fixtures.texts[2], ["entries": entries])
        #expect(try app.decision(action: text, ticket: try app.issue(try ConsentAction(text: text))) == "approve")

        // Spaces behind the action fill the line. With its end, the first one has 1 MiB.
        for (length, isAnswered) in [(1024 * 1024 - 1, true), (1024 * 1024, false)] {
            let ticket = try app.issue()
            let short = Fixtures.line(ticket: ticket, token: app.token).count
            let action = Fixtures.revealText + String(repeating: " ", count: length - short)
            let line = Fixtures.line(action: action, ticket: ticket, token: app.token)
            #expect(line.count == length)
            let answer = try app.answer(to: line)
            #expect((answer?.contains(#""approve""#) ?? false) == isAnswered)
            #expect((answer != nil) == isAnswered)
        }
    }

    @Test func approvalsStillGoToAPerson() throws {
        let app = try Running()
        let wire = ApprovalWireRequest(v: 1, type: "approval", id: "request1", token: app.token, request: sampleRequest(keys: ["A"]))
        let answer = try #require(try app.answer(to: try JSONEncoder().encode(wire)))
        #expect(Fixtures.object(answer)["decision"] as? String == "allow-once")
        #expect(app.asked.wait(timeout: .now()) == .success)
    }
}
