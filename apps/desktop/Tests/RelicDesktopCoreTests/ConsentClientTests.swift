import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Commands that need the person's consent")
struct ConsentClientTests {
    private let tickets = ConsentTickets()
    private let support = CLIOptionSupport()
    private static let item = "11111111-1111-4111-8111-111111111111"
    private static let revealed = #"{"id":"\#(item)","field":"password","revision":3,"value":"synthetic \"ü\"\n"}"#
    private static let approved = #"{"id":"acc_1","status":"approved","projectId":"prj_1","environment":"Production","folder":null,"keys":["A","B"],"allKeys":false,"expiresAt":"2026-12-25T12:30:00.000Z"}"#

    private func client(_ runner: any CommandRunning, tickets: ConsentTickets?) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                       support: support, sessionSupport: SessionSupport(), tickets: tickets)
    }

    private func answering(_ json: String, status: Int32 = 0) -> (RelicCLIClient, MockRunner) {
        let runner = MockRunner { _ in CommandResult(status: status, stdout: Data(json.utf8)) }
        return (client(runner, tickets: tickets), runner)
    }

    private static func refusal(_ code: String, _ message: String = "Run relic in a terminal.") -> CommandResult {
        CommandResult(status: 1, stdout: ProjectFixtures.error(code, message))
    }

    private func reveal(_ client: RelicCLIClient) async throws -> SecretValue {
        try await client.value(ofField: "password", item: Self.item, revision: 3)
    }

    /// The ticket on a request's stdin, which has to be the whole document.
    private static func ticket(_ request: CommandRequest) throws -> String {
        let text = String(decoding: request.standardInput ?? Data(), as: UTF8.self)
        let match = try #require(text.wholeMatch(of: #/\{"ticket":"([0-9a-f]{64})"\}/#))
        return String(match.1)
    }

    // MARK: Arguments

    @Test func argumentsAreExact() throws {
        #expect(try ProjectArguments.reviewAccess("acc_1", duration: nil)
            == ["access", "approve", "--json", "--review", "--", "acc_1"])
        #expect(try ProjectArguments.reviewAccess("-x", duration: .m30)
            == ["access", "approve", "--json", "--review", "--duration=30m", "--", "-x"])
        #expect(try ProjectArguments.approveAccess("acc_1", duration: nil)
            == ["access", "approve", "--json", "--desktop", "--stdin", "--", "acc_1"])
        #expect(try ProjectArguments.approveAccess("acc_1", duration: .h24)
            == ["access", "approve", "--json", "--desktop", "--stdin", "--duration=24h", "--", "acc_1"])
        let give = { mode in try ProjectArguments.giveAccess(to: " a@b ", projectID: "prj_1", organizationID: "org_1", mode: mode) }
        let target = ["--org=org_1", "--project=prj_1", "--", "a@b"]
        #expect(try give(.plain) == ["org", "approve", "--json", "--yes"] + target)
        #expect(try give(.review) == ["org", "approve", "--json", "--review"] + target)
        #expect(try give(.desktop) == ["org", "approve", "--json", "--desktop", "--stdin"] + target)
        #expect(try VaultArguments.reveal("password", of: "itm_1")
            == ["vault", "reveal", "--json", "--desktop", "--stdin", "--", "itm_1", "password"])
        for (id, field) in [("-itm", "password"), ("", "password"), ("itm_1", "--yes"), ("itm_1", ""), ("itm_1", "A B")] {
            #expect(throws: VaultError.self) { try VaultArguments.reveal(field, of: id) }
        }
        #expect(throws: VaultError.self) { try ProjectArguments.reviewAccess("a b", duration: nil) }
        #expect(throws: VaultError.self) { try ProjectArguments.approveAccess("", duration: nil) }
        #expect(AccessDuration.allCases.map { $0.milliseconds / 60_000 } == [15, 30, 60, 120, 240, 480, 1_440])
    }

    // MARK: The review

    @Test func aReviewIsRead() async throws {
        let (client, runner) = answering(#"{"action":\#(ConsentFixtures.texts[1])}"#)
        let review = try await client.reviewAccess("acc_1", for: .m30)
        #expect(ConsentAction.accessApprove(review) == .accessApprove(ConsentFixtures.approval()))
        #expect(runner.requests.map(\.standardInput) == [nil])
        #expect(runner.requests.map(\.timeout) == [195])
        #expect(tickets.count == 0)
        _ = try await client.reviewAccess("acc_1", for: nil)
        // Another request, another duration.
        await #expect(throws: VaultError.invalidOutput) { _ = try await client.reviewAccess("acc_2", for: nil) }
        await #expect(throws: VaultError.invalidOutput) { _ = try await client.reviewAccess("acc_1", for: .h1) }
    }

    @Test func anUnclearReviewIsRefused() async {
        let extra = ConsentFixtures.changing(ConsentFixtures.texts[1], ["later": 1])
        for json in ["", "{}", ConsentFixtures.texts[1], #"{"action":\#(extra)}"#, #"{"action":{"kind":"later"}}"#,
                     #"{"action":\#(ConsentFixtures.revealText)}"#] {
            await #expect(throws: VaultError.invalidOutput) { _ = try await answering(json).0.reviewAccess("acc_1", for: nil) }
        }
        let late = MockRunner { _ in throw CommandRunnerError.timedOut }
        await #expect(throws: VaultError.timedOut) {
            _ = try await client(late, tickets: tickets).reviewAccess("acc_1", for: nil)
        }
    }

    // MARK: Consent

    @Test func theTicketIsForThisProcessAndActionAndGoesOverStdin() async throws {
        let runner = MockRunner { [tickets] request in
            let ticket = try Self.ticket(request)
            #expect(!request.arguments.joined().contains(ticket))
            #expect(!request.environment.values.joined().contains(ticket))
            // What the socket's server does when the CLI asks.
            let decision = tickets.decide(ticketDigest: ConsentCrypto.digest(ticket), action: ConsentFixtures.revealText,
                                          processID: getpid())
            #expect(decision == .approve)
            return CommandResult(status: 0, stdout: Data(Self.revealed.utf8))
        }
        let value = try await reveal(client(runner, tickets: tickets))
        #expect(value == SecretValue("synthetic \"ü\"\n"))
        #expect(runner.requests.map(\.arguments)
            == [["vault", "reveal", "--json", "--desktop", "--stdin", "--", Self.item, "password"]])
        #expect(runner.requests.map(\.timeout) == [105])
    }

    @Test func approvingReturnsWhenTheAccessEnds() async throws {
        let (client, runner) = answering(Self.approved)
        let end = try await client.approveAccess(ConsentFixtures.approval(), for: .m30)
        #expect(end == Date(timeIntervalSince1970: 1_798_201_800))
        #expect(runner.requests.map(\.timeout) == [195])
        for (old, new) in [("acc_1", "acc_2"), ("approved", "pending"), ("prj_1", "prj_2"), ("Production", "Staging"),
                           ("null", "\"api\""), ("\"B\"", "\"C\""), ("false", "true"), ("2026-12-25T12:30:00.000Z", "soon")] {
            let other = Self.approved.replacingOccurrences(of: old, with: new)
            await #expect(throws: VaultError.outcomeUnknown) {
                _ = try await answering(other).0.approveAccess(ConsentFixtures.approval(), for: .m30)
            }
        }
    }

    @Test func aValueOfAnotherFieldIsRefused() async {
        for (old, new) in [(Self.item, "itm_2"), ("password", "username"), ("3,", "4,"), ("value", "later"), ("{", "[")] {
            let other = Self.revealed.replacingOccurrences(of: old, with: new)
            await #expect(throws: VaultError.invalidOutput) { _ = try await reveal(answering(other).0) }
        }
    }

    @Test func theTicketEndsWithTheCommand() async {
        let results: [@Sendable () throws -> CommandResult] = [
            { CommandResult(status: 0, stdout: Data(Self.revealed.utf8)) }, { CommandResult(status: 0) },
            { Self.refusal("network") }, { throw CommandRunnerError.timedOut }, { throw CommandRunnerError.outputLimitExceeded },
            { CommandResult(status: 9) },
        ]
        for result in results {
            let runner = MockRunner { [tickets] _ in
                #expect(tickets.count == 1)
                return try result()
            }
            _ = try? await reveal(client(runner, tickets: tickets))
            #expect(runner.requests.count == 1)
            #expect(tickets.count == 0)
        }
    }

    @Test func withoutTicketsNothingIsStarted() async {
        let runner = MockRunner { _ in CommandResult(status: 0) }
        await #expect(throws: VaultError.confirmationFailed) { _ = try await reveal(client(runner, tickets: nil)) }
        #expect(runner.requests.isEmpty)
    }

    /// Locks between the start of the command and its launch.
    private struct LockingRunner: CommandRunning {
        let tickets: ConsentTickets
        let inner: MockRunner
        func run(_ request: CommandRequest) async throws -> CommandResult { try await inner.run(request) }
        func run(_ request: CommandRequest, lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
            tickets.removeAll()
            return try await inner.run(request, lateInput: lateInput)
        }
    }

    @Test func aLockBeforeTheLaunchLeavesNoTicket() async {
        let inner = MockRunner { [tickets] request in
            #expect(request.standardInput == nil)
            #expect(tickets.count == 0)
            return Self.refusal("invalid_option", "--stdin needs the ticket document from Relic Desktop, and nothing else.")
        }
        await #expect(throws: VaultError.confirmationFailed) {
            _ = try await reveal(client(LockingRunner(tickets: tickets, inner: inner), tickets: tickets))
        }
        #expect(inner.requests.count == 1)
    }

    // MARK: Failures

    @Test(arguments: ["ticket_rejected", "approval_failed", "approval_busy", "approval_required", "desktop_unavailable",
                      "desktop_unsupported"])
    func theCLIsSentenceAboutAConsentIsNeverShown(_ code: String) async {
        for run in calls {
            let runner = MockRunner { _ in Self.refusal(code) }
            await #expect(throws: VaultError.confirmationFailed) { try await run(client(runner, tickets: tickets)) }
        }
    }

    private var calls: [(RelicCLIClient) async throws -> Void] {
        [{ _ = try await $0.reviewAccess("acc_1", for: nil) }, { _ = try await self.reveal($0) },
         { _ = try await $0.approveAccess(ConsentFixtures.approval(), for: nil) }]
    }

    @Test func aChangedReviewHasTheAppsWords() async {
        for run in calls {
            let runner = MockRunner { _ in Self.refusal("review_changed", "Run `relic access list` again.") }
            await #expect(throws: VaultError.reviewChanged) { try await run(client(runner, tickets: tickets)) }
        }
        for error in [VaultError.reviewChanged, .confirmationFailed] {
            #expect(!error.isAboutSession)
            #expect(!error.leavesListsInDoubt)
            #expect(error.brief == error.message)
        }
        #expect(VaultError.reviewChanged.title == "Changed since you looked")
        #expect(VaultError.confirmationFailed.title == "Not confirmed")
    }

    @Test func anUnclearEndMayHaveApproved() async {
        for result in [{ throw CommandRunnerError.timedOut }, { throw CommandRunnerError.outputLimitExceeded },
                       { CommandResult(status: 9) }, { CommandResult(status: 0) }] as [@Sendable () throws -> CommandResult] {
            await #expect(throws: VaultError.outcomeUnknown) {
                _ = try await client(MockRunner { _ in try result() }, tickets: tickets)
                    .approveAccess(ConsentFixtures.approval(), for: nil)
            }
        }
        await #expect(throws: VaultError.network(detail: "Couldn't reach Relic.")) {
            _ = try await client(MockRunner { _ in Self.refusal("network", "Couldn't reach Relic.") }, tickets: tickets)
                .approveAccess(ConsentFixtures.approval(), for: nil)
        }
    }

    /// Reading a field changes nothing, so its failures don't send the person to look at a list.
    @Test func aValueThatDidntComeIsNoChange() async {
        let ends: [(@Sendable () throws -> CommandResult, VaultError)] = [
            ({ throw CommandRunnerError.timedOut }, .timedOut), ({ throw CommandRunnerError.outputLimitExceeded }, .outputTooLarge),
            ({ CommandResult(status: 9) }, .commandFailed(status: 9, detail: nil)), ({ CommandResult(status: 0) }, .invalidOutput),
            ({ Self.refusal("network", "Request timed out.") }, .network(detail: "Request timed out.")),
        ]
        for (end, error) in ends {
            await #expect(throws: error) { _ = try await reveal(client(MockRunner { _ in try end() }, tickets: tickets)) }
        }
    }

    @Test(arguments: ["--json", "--review", "--desktop"])
    func anOlderCLIIsAskedOncePerCommand(_ option: String) async throws {
        let runner = MockRunner { request in
            request.arguments.contains(option)
                ? CommandResult(status: 1, stdout: Data("\n".utf8), stderr: Data("error: unknown option '\(option)'\n".utf8))
                : CommandResult(status: 1)
        }
        let client = client(runner, tickets: tickets)
        let isReview = option == "--review"
        for _ in 0..<2 {
            await #expect(throws: VaultError.unsupportedCLI) {
                if isReview { _ = try await client.reviewAccess("acc_1", for: nil) } else { _ = try await reveal(client) }
            }
        }
        #expect(runner.requests.count == 1)
        // The refusal is about that command and that option.
        #expect(support.mayAccept("member add \(option)", Fixtures.executable))
        _ = try? await client.approveAccess(ConsentFixtures.approval(), for: nil)
        #expect(runner.requests.count == 2)
        let updated = ValidatedExecutable(configuredPath: "/a", resolvedPath: "/a", sha256: "cd", size: 1)
        #expect(support.mayAccept(isReview ? "access approve --review" : "vault reveal --desktop", updated))
        #expect(!support.mayAccept(isReview ? "access approve --review" : "vault reveal --desktop", Fixtures.executable))
    }
}
