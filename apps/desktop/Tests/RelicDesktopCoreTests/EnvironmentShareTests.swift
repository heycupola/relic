import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Environment shares")
struct EnvironmentShareTests {
    private typealias F = ConsentFixtures

    private static let key = String(repeating: "c0aaff6ae38d0e44", count: 4)
    private static let production = EnvironmentAddress(projectID: "prj_1", environment: "Production")
    private static let shared = #"{"id":"shr_9","revision":1,"projectId":"prj_1","environment":"Production","recipient":"alice@example.test","recipientFingerprint":"ab12","keyCount":2}"#
    private static let refreshed = #"{"id":"shr_1","revision":4,"projectId":"prj_1","environment":"Production","recipient":"alice@example.test","recipientFingerprint":"ab12","keyCount":0}"#

    private static func client(_ runner: MockRunner, tickets: ConsentTickets? = ConsentTickets()) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                       support: CLIOptionSupport(), sessionSupport: SessionSupport(), tickets: tickets)
    }

    private static func review(_ action: String) -> MockRunner {
        MockRunner { _ in CommandResult(status: 0, stdout: Data(#"{"action":\#(action)}"#.utf8)) }
    }

    private static func refusing(_ code: String, _ message: String) -> RelicCLIClient {
        client(MockRunner { _ in CommandResult(status: 1, stdout: ProjectFixtures.error(code, message)) })
    }

    private static func fields(_ index: Int, _ changes: [String: Any] = [:]) -> ConsentAction.EnvironmentShare {
        switch F.action(index, changes) {
        case .environmentShare(let share), .environmentRefresh(let share): share
        default: fatalError()
        }
    }

    // MARK: The list

    private static func row(_ id: String = "shr_1", _ more: String = #""environment":"dev","project":"Shop","otherParty":"a@b""#,
                            revision: String = "2", keys: String = "13", updated: String = "1798200000500") -> String {
        #"{"id":"\#(id)","revision":\#(revision),"keyCount":\#(keys),"updatedAt":\#(updated),\#(more)}"#
    }

    private static func list(received: [String] = [], sent: [String] = [], key: String = key) -> String {
        #"{"fingerprint":"\#(key)","received":[\#(received.joined(separator: ","))],"sent":[\#(sent.joined(separator: ","))]}"#
    }

    @Test func readsTheShares() async throws {
        let (client, runner) = answering(Self.list())
        #expect(try await client.environmentShares() == EnvironmentShareList(ownKey: Self.key))
        #expect(runner.requests.map(\.arguments) == [["env", "shares", "--json"]])
        #expect(runner.requests.map(\.timeout) == [135])

        let nameless = Self.row("shr_2", #""environment":null,"project":null,"otherParty":null"#)
        let odd = Self.row("shr_3", #""environment":"d\u202eev","project":"\u200b","otherParty":"a\n@b""#)
        let all = try await answering(Self.list(received: [nameless, odd], sent: [Self.row(), Self.row()])).0.environmentShares()
        let date = Date(timeIntervalSince1970: 1_798_200_000.5)
        #expect(all.sent == [EnvironmentShare(id: "shr_1", revision: 2, keyCount: 13, project: "Shop", environment: "dev",
                                              otherParty: "a@b", updatedAt: date)])
        #expect(all.received == [
            EnvironmentShare(id: "shr_2", revision: 2, keyCount: 13, project: nil, environment: nil, otherParty: nil, updatedAt: date),
            EnvironmentShare(id: "shr_3", revision: 2, keyCount: 13, project: nil, environment: "d ev", otherParty: "a @b", updatedAt: date),
        ])
        #expect(all.omitted == 0)
    }

    @Test func anOddShareIsCountedAndAnOddListRefused() async throws {
        let odd = [Self.row(""), Self.row("a b"), Self.row("a", revision: "0"), Self.row("a", keys: "-1"), Self.row("a", keys: "1.5"),
                   Self.row("a", updated: "0"), Self.row("a", updated: "1e16"), Self.row("a", updated: #""2026-12-25T12:00:00.000Z""#),
                   Self.row("a", #""environment":7"#), "7", "{}"]
        let partial = try await answering(Self.list(received: odd, sent: [Self.row()])).0.environmentShares()
        #expect(partial.received.isEmpty)
        #expect(partial.sent.count == 1)
        #expect(partial.omitted == odd.count)

        let many = (0..<EnvironmentShareDecoder.maxShares).map { Self.row("shr_\($0)") }
        #expect(try await answering(Self.list(received: many, sent: many)).0.environmentShares().received.count == many.count)
        let wrong = ["", "[]", "{}", Self.list(sent: ["7"]), Self.list(received: many + [Self.row("a")]), Self.list(sent: many + [Self.row("a")]),
                     Self.list(key: ""), Self.list(key: "ab12"), Self.list(key: String(Self.key.dropLast()) + "g"),
                     Self.list(key: Self.key + "a"), Self.list() + String(repeating: " ", count: 1024 * 1024)]
        for text in wrong {
            await #expect(throws: VaultError.invalidOutput) { _ = try await answering(text).0.environmentShares() }
        }
    }

    // MARK: The reviews

    @Test func aReviewIsForWhatWasAskedFor() async throws {
        let share = Self.review(F.texts[2])
        // The address as it was sent, or in lowercase.
        for email in ["alice@example.test", " Alice@Example.test "] {
            _ = try await Self.client(share).reviewEnvironmentShare(of: Self.production, id: "env_1", with: email)
        }
        #expect(share.requests.map(\.arguments) == ["alice@example.test", "Alice@Example.test"].map {
            ["env", "share", "--json", "--review", "--project=prj_1", "--environment=Production", "--", $0]
        })
        #expect(share.requests.allSatisfy { $0.timeout == 75 && $0.standardInput == nil })

        let refresh = Self.review(F.texts[3])
        _ = try await Self.client(refresh).reviewShareRefresh("shr_1")
        #expect(refresh.requests.map(\.arguments) == [["env", "refresh", "--json", "--review", "--", "shr_1"]])
        #expect(refresh.requests.map(\.timeout) == [75])
    }

    @Test func anyOtherReviewIsRefused() async {
        let others: [[String: Any]] = [["shareId": "shr_1"], ["projectId": "prj_2"], ["environmentId": "env_2"], ["environment": "production"],
                                       ["recipientEmail": "bob@example.test"], ["recipientEmail": "Alice@example.test"]]
        for text in others.map({ F.changing(F.texts[2], $0) }) + [F.texts[3], F.texts[5], "{}"] {
            await #expect(throws: VaultError.invalidOutput, "\(text)") {
                _ = try await Self.client(Self.review(text)).reviewEnvironmentShare(of: Self.production, id: "env_1", with: "alice@example.test")
            }
        }
        for text in [F.changing(F.texts[3], ["shareId": "shr_2"]), F.changing(F.texts[3], ["shareId": "SHR_1"]), F.texts[2], "{}"] {
            await #expect(throws: VaultError.invalidOutput, "\(text)") {
                _ = try await Self.client(Self.review(text)).reviewShareRefresh("shr_1")
            }
        }
        // Two spellings of one name are two names.
        let accent = Self.review(F.changing(F.texts[2], ["environment": "Cafe\u{301}"]))
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await Self.client(accent).reviewEnvironmentShare(of: EnvironmentAddress(projectID: "prj_1", environment: "Caf\u{E9}"),
                                                                     id: "env_1", with: "alice@example.test")
        }
    }

    /// Nothing else is tried, and nothing is shared.
    @Test(arguments: ["--review", "--json"]) func aCLIWithoutTheReviewIsTooOld(_ option: String) async {
        let runner = MockRunner { _ in CommandResult(status: 1, stderr: Data("error: unknown option '\(option)'\n".utf8)) }
        let client = Self.client(runner)
        for _ in 0..<2 {
            await #expect(throws: VaultError.unsupportedCLI) {
                _ = try await client.reviewEnvironmentShare(of: Self.production, id: "env_1", with: "a@b")
            }
            await #expect(throws: VaultError.unsupportedCLI) { _ = try await client.reviewShareRefresh("shr_1") }
        }
        #expect(runner.requests.count == 2)
        #expect(runner.requests.allSatisfy { $0.arguments.contains("--review") })
    }

    @Test func badInputRunsNothing() async {
        let runner = MockRunner { _ in CommandResult(status: 0) }
        let client = Self.client(runner)
        let calls: [() async throws -> Void] = [
            { _ = try await client.reviewEnvironmentShare(of: Self.production, id: "env_1", with: "alice") },
            { _ = try await client.reviewEnvironmentShare(of: Self.production, id: "env_1", with: "a@b\nc") },
            { _ = try await client.reviewEnvironmentShare(of: EnvironmentAddress(projectID: "prj_1", environment: "a\nb"), id: "env_1", with: "a@b") },
            { _ = try await client.reviewEnvironmentShare(of: EnvironmentAddress(projectID: "", environment: "a"), id: "env_1", with: "a@b") },
            { _ = try await client.reviewShareRefresh("a b") },
            { try await client.revokeShare("") },
        ]
        for call in calls {
            do {
                try await call()
                Issue.record("did not throw")
            } catch {
                guard case .invalidInput = error as? VaultError else { Issue.record("threw \(error)"); continue }
            }
        }
        #expect(runner.requests.isEmpty)
    }

    // MARK: The runs

    @Test func theRunHasATicketForTheReviewedAction() async throws {
        let share = Self.fields(2, ["revision": 1]), refresh = Self.fields(3)
        let runs: [(ConsentAction, [String], String, (RelicCLIClient) async throws -> Void)] = [
            (.environmentShare(share), ["env", "share", "--json", "--desktop", "--stdin", "--project=prj_1", "--environment=Production", "--",
                                        "Alice@example.test"], Self.shared,
             { try await $0.shareEnvironment(with: " Alice@example.test", reviewed: share) }),
            (.environmentRefresh(refresh), ["env", "refresh", "--json", "--desktop", "--stdin", "--", "shr_1"], Self.refreshed,
             { try await $0.refreshShare(reviewed: refresh) }),
        ]
        for (action, arguments, answer, run) in runs {
            let tickets = ConsentTickets(), text = action == .environmentShare(share) ? F.changing(F.texts[2], ["revision": 1]) : F.texts[3]
            let runner = MockRunner { request in
                let input = String(decoding: request.standardInput ?? Data(), as: UTF8.self)
                let ticket = String(try #require(input.wholeMatch(of: #/\{"ticket":"([0-9a-f]{64})"\}/#)).1)
                #expect(tickets.decide(ticketDigest: ConsentCrypto.digest(ticket), action: text, processID: getpid()) == .approve)
                return CommandResult(status: 0, stdout: Data(answer.utf8))
            }
            try await run(Self.client(runner, tickets: tickets))
            #expect(runner.requests.map(\.arguments) == [arguments])
            #expect(runner.requests.map(\.timeout) == [135])
            #expect(tickets.count == 0)

            // Another answer than the reviewed one, or none.
            let changes: [[String: Any]] = [["projectId": "prj_2"], ["revision": 2], ["recipientFingerprint": "ab13"], ["id": "a b"]]
            for other in changes.map({ F.changing(answer, $0) }) + ["", "{}"] {
                let late = MockRunner { _ in CommandResult(status: 0, stdout: Data(other.utf8)) }
                await #expect(throws: VaultError.outcomeUnknown, "\(other)") { try await run(Self.client(late)) }
            }
            // Without a ticket nothing starts.
            let unasked = MockRunner { _ in CommandResult(status: 0, stdout: Data(answer.utf8)) }
            await #expect(throws: VaultError.confirmationFailed) { try await run(Self.client(unasked, tickets: nil)) }
            #expect(unasked.requests.isEmpty)
            await #expect(throws: VaultError.reviewChanged) { try await run(Self.refusing("review_changed", "Run it again.")) }
        }
        // A share of its own kind only.
        await #expect(throws: VaultError.reviewChanged) { try await answering("{}").0.refreshShare(reviewed: share) }
    }

    @Test func revokingChecksItsAnswer() async throws {
        let (client, runner) = answering(#"{"id":"shr_1","revoked":true}"#)
        try await client.revokeShare("shr_1")
        #expect(runner.requests.map(\.arguments) == [["env", "revoke", "--json", "--yes", "--", "shr_1"]])
        #expect(runner.requests.map(\.timeout) == [45])
        for other in [#"{"id":"shr_2","revoked":true}"#, #"{"id":"shr_1","revoked":false}"#, #"{"id":"shr_1"}"#, ""] {
            await #expect(throws: VaultError.outcomeUnknown) { try await answering(other).0.revokeShare("shr_1") }
        }
    }

    // MARK: Refusals

    static let refusals: [(code: String, message: String, error: VaultError)] = [
        ("failed", "No account that you can share with has this email. Its owner first has to run `relic member allow sam@example.test`.",
         .invalidInput("No account that you can share with has this email. Its owner first has to run `relic member allow sam@example.test`.")),
        ("failed", "This person already has project-wide access. An environment share cannot narrow it.",
         .invalidInput("This person already has project-wide access. An environment share cannot narrow it.")),
        ("failed", "Choose another verified account with encryption keys.",
         .invalidInput("Choose another verified account with encryption keys.")),
        ("failed", "A verified recipient with encryption keys is required.",
         .invalidInput("A verified recipient with encryption keys is required.")),
        ("failed", "Already shared. Refresh the existing publication instead.",
         .invalidInput("Already shared with them. To send the current values, choose Refresh… under Environment Shares… in the account menu.")),
        ("failed", "Environment not found", .notFound(.environment, detail: nil)),
        ("environment_not_found", "No environment \"x\".", .notFound(.environment, detail: nil)),
        ("failed", "Project share not found", .notFound(.environmentShare, detail: nil)),
        ("failed", "Environment share limit reached.", .commandFailed(status: 1, detail: "Environment share limit reached.")),
        ("failed", "Protected environments can't be published. Use a scoped access request instead.",
         .commandFailed(status: 1, detail: "Protected environments can't be published. Use a scoped access request instead.")),
        ("failed", "Bad\u{202E} text", .commandFailed(status: 1, detail: "Bad  text")),
        ("review_changed", "Run it again.", .reviewChanged),
    ]

    @Test(arguments: refusals.indices) func aRefusalSaysWhy(_ index: Int) async {
        let (code, message, error) = Self.refusals[index]
        let client = Self.refusing(code, message)
        await #expect(throws: error) { _ = try await client.reviewEnvironmentShare(of: Self.production, id: "env_1", with: "a@b") }
        await #expect(throws: error) { _ = try await client.reviewShareRefresh("shr_1") }
        await #expect(throws: error) { try await client.revokeShare("shr_1") }
    }

    @Test func aMissingShareHasItsOwnSentence() {
        let gone = VaultError.notFound(.environmentShare, detail: nil)
        #expect(gone.title == "Environment share not found")
        #expect(gone.message == "This share no longer exists.")
        #expect(gone.saysListsAreOld)
    }

    @Test func theCommandForTerminalHoldsNothingButTheID() {
        #expect(TerminalCommand.useShare("shr_1") == "relic env use shr_1 -- ")
        for bad in ["", "-shr", "--yes", "a b", "a;b", "$(x)", "a\nb", String(repeating: "a", count: 129)] {
            #expect(TerminalCommand.useShare(bad) == nil)
        }
    }

    @Test func aLongNameIsShortInTheQuestion() {
        let long = String(repeating: "a", count: 90)
        #expect(AuthenticationReason.shareEnvironment(long, of: long, with: long + "@b").count == "share  in  with ".count + 3 * 64)
        #expect(AuthenticationReason.refreshShare(of: "dev", of: "Sh\u{202E}op", with: "a@b") == "send the current values of dev in Sh op to a@b")
    }
}
