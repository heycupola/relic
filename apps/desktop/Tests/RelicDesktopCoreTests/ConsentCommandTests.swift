import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Five commands that need the consent on a newer CLI only")
struct ConsentCommandTests {
    private typealias F = ConsentFixtures

    /// One command: how it is reviewed and run, what the review prints, and what the run answers.
    struct Command: Sendable {
        let name: String
        /// Returns whether there was a review.
        let review: @Sendable (RelicCLIClient) async throws -> ConsentAction?
        let run: @Sendable (RelicCLIClient, ConsentAction?) async throws -> Void
        let words: [String]
        let rest: [String]
        let timeout: TimeInterval
        let action: String
        /// Another value for each field that must be the one that was asked for, as JSON text.
        let others: [(field: String, value: String)]
        let answer: String
        /// What goes behind `--json` without a consent.
        var plainOptions: [String] = []
    }

    private static func approval(organization: String = "org_1", _ projects: String...) -> String {
        #"{"kind":"org.approve","organizationId":"\#(organization)","organizationName":"Acme","projects":[\#(projects.joined(separator: ","))]}"#
    }

    private static func waitingProject(_ id: String = "prj_1", _ emails: String...) -> String {
        let members = emails.map { #"{"userId":"usr_1","email":"\#($0)","name":"Jos\u00e9","keyFingerprint":"ab12"}"# }
        return #"{"projectId":"\#(id)","projectName":"Shop","keyVersion":2,"members":[\#(members.joined(separator: ","))]}"#
    }

    private static let kelvin = #"kelvin\u00e9@example.test"#

    private static let override = SecretAddress(projectID: "prj_1", environment: "Production", folder: " Caf\u{E9} ", key: "API_KEY")
    private static let link = NewVaultLink(field: "password", variable: "GITHUB_TOKEN", projectID: "prj_1", environment: "Development",
                                           folder: " Caf\u{E9}")

    static let commands: [Command] = [
        Command(
            name: "member add",
            review: { try await $0.reviewCollaborator(" Jos\u{E9}@example.test ", role: nil, inProject: "prj_1").map(ConsentAction.memberAdd) },
            run: { client, action in
                var reviewed: ConsentAction.MemberAdd?
                if case .memberAdd(let fields)? = action { reviewed = fields }
                try await client.addCollaborator(" Jos\u{E9}@example.test ", role: nil, toProject: "prj_1", priceConfirmed: false, reviewed: reviewed)
            },
            words: ["member", "add"], rest: ["--project=prj_1", "--", "Jos\u{E9}@example.test"], timeout: 195,
            action: F.changing(F.texts[5], ["email": "Jos\u{E9}@example.test"]),
            others: [("projectId", #""prj_2""#), ("email", #""Jose\u0301@example.test""#), ("email", #""JOS\u00c9@example.test""#),
                     ("email", #""jose@example.test""#), ("role", #""editor""#)],
            answer: #"{"status":"added","projectId":"prj_1","email":"jos\u00e9@example.test"}"#),
        Command(
            name: "access unprotect",
            review: { try await $0.reviewUnprotection(of: EnvironmentAddress(projectID: "prj_1", environment: "Production"), id: "env_1")
                .map(ConsentAction.accessUnprotect) },
            run: { client, action in
                var reviewed: ConsentAction.AccessUnprotect?
                if case .accessUnprotect(let fields)? = action { reviewed = fields }
                try await client.setProtection(false, of: EnvironmentAddress(projectID: "prj_1", environment: "Production"), reviewed: reviewed)
            },
            words: ["access", "unprotect"], rest: ["--project=prj_1", "--environment=Production"], timeout: 75,
            action: F.texts[6],
            others: [("projectId", #""prj_2""#), ("environmentId", #""env_2""#), ("environment", #""production""#)],
            answer: #"{"projectId":"prj_1","environment":"Production","isProtected":false}"#),
        Command(
            name: "access override",
            review: { try await $0.reviewOverride(of: override, environmentID: "env_1", folderID: "fld_1", allKeys: false, for: .m30, reason: " INC \u{E9} ")
                .map(ConsentAction.accessOverride) },
            run: { client, action in
                var reviewed: ConsentAction.AccessOverride?
                if case .accessOverride(let fields)? = action { reviewed = fields }
                _ = try await client.overrideProtection(of: override, allKeys: false, for: .m30, reason: " INC \u{E9} ", reviewed: reviewed)
            },
            words: ["access", "override"],
            rest: ["--project=prj_1", "--environment=Production", "--folder= Caf\u{E9} ", "--keys=API_KEY", "--duration=30m", "--reason=INC \u{E9}"],
            timeout: 75,
            // The stored name of the folder, which is the one that was sent.
            action: F.changing(F.texts[7], ["folder": " Caf\u{E9} ", "keys": ["API_KEY"], "reason": "INC \u{E9}"]),
            others: [("projectId", #""prj_2""#), ("environmentId", #""env_2""#), ("environment", #""Staging""#),
                     ("folderId", #""fld_2""#), ("folder", #""Caf\u00e9""#), ("folder", #"" Cafe\u0301 ""#),
                     ("keys", #"["API_KEY","B"]"#), ("keys", #"["Api_key"]"#), ("keys", "[]"), ("allKeys", "true"),
                     ("durationMs", "3600000"), ("reason", #""INC e\u0301""#)],
            answer: SharingFixtures.row("acc_1", status: "approved", folder: #"" caf\u00e9 ""#, expiresAt: "1798201838000",
                                        via: #""break_glass""#, requester: false)),
        Command(
            name: "vault link",
            review: { try await $0.reviewLink(link, of: "itm_1").map(ConsentAction.vaultLink) },
            run: { client, action in
                var reviewed: ConsentAction.VaultLink?
                if case .vaultLink(let fields)? = action { reviewed = fields }
                try await client.link(link, of: "itm_1", reviewed: reviewed)
            },
            words: ["vault", "link"],
            rest: ["--as=GITHUB_TOKEN", "--field=password", "--environment=Development", "--project=prj_1", "--folder= Caf\u{E9}", "--", "itm_1"],
            timeout: 255,
            // The stored name can have another case than the one that was sent.
            action: F.changing(F.texts[4], ["folder": " Caf\u{E9}", "environment": "development"]),
            others: [("itemId", #""itm_2""#), ("field", #""url""#), ("as", #""TOKEN""#), ("projectId", #""prj_2""#),
                     ("environment", #""dev""#), ("profile", #""server""#), ("folder", "null"), ("folder", #""Caf\u00e9""#),
                     ("folder", #"" Cafe\u0301""#), ("override", "true")],
            answer: #"{"id":"itm_1","link":{"projectId":"prj_1","as":"GITHUB_TOKEN","field":"password"}}"#),
        Command(
            name: "org approve",
            review: { try await $0.reviewGiveAccess(to: " kelvin\u{E9}@example.test ", inProject: "prj_1", ofOrganization: "org_1").map(ConsentAction.orgApprove) },
            run: { client, action in
                var reviewed: ConsentAction.OrgApprove?
                if case .orgApprove(let fields)? = action { reviewed = fields }
                try await client.giveAccess(to: " kelvin\u{E9}@example.test ", inProject: "prj_1", ofOrganization: "org_1", reviewed: reviewed)
            },
            words: ["org", "approve"], rest: ["--org=org_1", "--project=prj_1", "--", "kelvin\u{E9}@example.test"], timeout: 135,
            action: approval(waitingProject("prj_1", kelvin)),
            others: [("organizationId", #""org_2""#), ("projects", "[]"), ("projects", "[\(waitingProject("prj_2", kelvin))]"),
                     ("projects", "[\(waitingProject("prj_1", kelvin)),\(waitingProject("prj_2", kelvin))]"),
                     ("projects", "[\(waitingProject("prj_1", kelvin)),\(waitingProject("prj_1", kelvin))]"),
                     ("projects", "[\(waitingProject("prj_1"))]"), ("projects", "[\(waitingProject("prj_1", kelvin, "alice@example.test"))]"),
                     ("projects", "[\(waitingProject("prj_1", kelvin, kelvin))]"), ("projects", "[\(waitingProject("prj_1", "alice@example.test"))]"),
                     ("projects", "[\(waitingProject("prj_1", #"kelvine\u0301@example.test"#))]"),
                     // Another case is another address. The Kelvin sign is a "k" only in lowercase.
                     ("projects", "[\(waitingProject("prj_1", #"Kelvin\u00e9@example.test"#))]"),
                     ("projects", "[\(waitingProject("prj_1", #"\u212aelvin\u00e9@example.test"#))]")],
            answer: #"{"status":"approved","projects":[{"id":"prj_1","name":"Shop","members":["kelvin\u00e9@example.test"]}]}"#,
            plainOptions: ["--yes"]),
    ]

    private static func client(_ runner: any CommandRunning, tickets: ConsentTickets? = ConsentTickets()) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                       support: CLIOptionSupport(), sessionSupport: SessionSupport(), tickets: tickets)
    }

    private static func review(_ action: String) -> CommandResult {
        CommandResult(status: 0, stdout: Data(#"{"action":\#(action)}"#.utf8))
    }

    private static func refusal(_ code: String, _ message: String) -> CommandResult {
        CommandResult(status: 1, stdout: ProjectFixtures.error(code, message))
    }

    private static func unknown(_ option: String) -> CommandResult {
        CommandResult(status: 1, stdout: Data("\n".utf8), stderr: Data("error: unknown option '\(option)'\n".utf8))
    }

    /// `text` with one field replaced by JSON text, so that the bytes are exactly these.
    private static func replacing(_ field: String, with value: String, in text: String) -> String {
        let marker = "synthetic-marker"
        return F.changing(text, [field: marker]).replacingOccurrences(of: "\"\(marker)\"", with: value)
    }

    // MARK: The review

    @Test(arguments: commands.indices)
    func aReviewSaysWhatWasAskedFor(_ index: Int) async throws {
        let command = Self.commands[index]
        let runner = MockRunner { _ in Self.review(command.action) }
        let action = try await command.review(Self.client(runner))
        #expect(action == (try ConsentAction(text: command.action)))
        #expect(runner.requests.map(\.arguments) == [command.words + ["--json", "--review"] + command.rest])
        #expect(runner.requests.map(\.timeout) == [command.timeout])
        #expect(runner.requests.map(\.standardInput) == [nil])
    }

    @Test(arguments: commands.indices)
    func anyDifferenceIsRefused(_ index: Int) async {
        let command = Self.commands[index]
        for (field, value) in command.others {
            let other = Self.replacing(field, with: value, in: command.action)
            #expect(throws: Never.self, "\(field)") { try ConsentAction(text: other) }
            await #expect(throws: VaultError.invalidOutput, "\(field) \(value)") {
                _ = try await command.review(Self.client(MockRunner { _ in Self.review(other) }))
            }
        }
        // Another kind, and no action at all.
        for output in [Self.review(F.texts[index == 0 ? 6 : 5]), Self.review("{}"), CommandResult(status: 0)] {
            await #expect(throws: VaultError.invalidOutput) {
                _ = try await command.review(Self.client(MockRunner { _ in output }))
            }
        }
    }

    @Test func whatWasAskedForInOtherForms() async throws {
        let member = MockRunner { _ in Self.review(F.changing(F.texts[5], ["role": "editor"])) }
        #expect(try await Self.client(member).reviewCollaborator("alice@example.test", role: .editor, inProject: "prj_1")?.role == .editor)
        #expect(member.requests[0].arguments
            == ["member", "add", "--json", "--review", "--role=editor", "--project=prj_1", "--", "alice@example.test"])

        // The CLI finds an account by the address as typed, or else in lowercase, and names the form that it found.
        let lower = MockRunner { _ in Self.review(F.changing(F.texts[5], ["email": "jos\u{E9}@example.test"])) }
        #expect(try await Self.client(lower).reviewCollaborator(" Jos\u{C9}@Example.test ", role: nil, inProject: "prj_1")?.email
            == "jos\u{E9}@example.test")

        let all = MockRunner { _ in
            Self.review(F.changing(F.texts[7], ["folderId": NSNull(), "folder": NSNull(), "keys": [String](), "allKeys": true, "reason": "x"]))
        }
        let root = SecretAddress(projectID: "prj_1", environment: "Production", key: "API_KEY")
        #expect(try await Self.client(all).reviewOverride(of: root, environmentID: "env_1", folderID: nil, allKeys: true, for: .m30, reason: "x")?.allKeys == true)

        // The root is not the folder that was asked for, and a folder is not the root.
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await Self.client(all).reviewOverride(of: Self.override, environmentID: "env_1", folderID: "fld_1", allKeys: true,
                                                          for: .m30, reason: "x")
        }
        let inFolder = MockRunner { _ in Self.review(F.changing(F.texts[7], ["keys": [String](), "allKeys": true, "reason": "x"])) }
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await Self.client(inFolder).reviewOverride(of: root, environmentID: "env_1", folderID: nil, allKeys: true, for: .m30, reason: "x")
        }

        let replacing = MockRunner { _ in Self.review(F.changing(F.texts[4], ["override": true])) }
        let link = NewVaultLink(field: "password", variable: "GITHUB_TOKEN", projectID: "prj_1", environment: "development", replacesExisting: true)
        #expect(try await Self.client(replacing).reviewLink(link, of: "itm_1")?.override == true)
        #expect(replacing.requests[0].arguments == ["vault", "link", "--json", "--review", "--as=GITHUB_TOKEN", "--field=password",
                                                    "--environment=development", "--project=prj_1", "--override", "--", "itm_1"])
    }

    @Test(arguments: commands.indices)
    func aCLIWithoutTheReviewIsAskedOnce(_ index: Int) async throws {
        let command = Self.commands[index]
        let runner = MockRunner { _ in Self.unknown("--review") }
        let client = Self.client(runner)
        for _ in 0..<2 { #expect(try await command.review(client) == nil) }
        #expect(runner.requests.count == 1)
        // The refusal is about this command alone, and about this file.
        for other in Self.commands where other.name != command.name { #expect(try await other.review(client) == nil) }
        #expect(runner.requests.count == Self.commands.count)
        #expect(client.support.mayAccept("\(command.name) --review --json", Fixtures.executable))
        let updated = ValidatedExecutable(configuredPath: "/a", resolvedPath: "/a", sha256: "cd", size: 1)
        #expect(client.support.mayAccept("\(command.name) --review", updated))
    }

    @Test(arguments: commands.indices)
    func aCLIWithoutJSONCantDoItAtAll(_ index: Int) async {
        let command = Self.commands[index]
        let runner = MockRunner { _ in Self.unknown("--json") }
        let client = Self.client(runner)
        for _ in 0..<2 { await #expect(throws: VaultError.unsupportedCLI) { _ = try await command.review(client) } }
        #expect(runner.requests.count == 1)
    }

    /// Nothing was sent, so no end of a review is an unknown outcome.
    @Test(arguments: commands.indices)
    func aReviewFailsLikeARead(_ index: Int) async {
        let command = Self.commands[index]
        let ends: [(@Sendable () throws -> CommandResult, VaultError)] = [
            ({ throw CommandRunnerError.timedOut }, .timedOut), ({ throw CommandRunnerError.outputLimitExceeded }, .outputTooLarge),
            ({ CommandResult(status: 9) }, .commandFailed(status: 9, detail: nil)),
            ({ Self.refusal("network", "Request timed out.") }, .network(detail: "Request timed out.")),
            ({ Self.refusal("not_logged_in", "Not logged in.") }, .signedOut(detail: "Not logged in.")),
            ({ Self.refusal("environment_not_found", "No.") }, .notFound(.environment, detail: "No.")),
        ]
        for (end, error) in ends {
            await #expect(throws: error) { _ = try await command.review(Self.client(MockRunner { _ in try end() })) }
        }
    }

    // MARK: The run

    @Test(arguments: commands.indices)
    func theRunShowsATicketForTheReviewedAction(_ index: Int) async throws {
        let command = Self.commands[index]
        let tickets = ConsentTickets()
        let runner = MockRunner { request in
            let text = String(decoding: request.standardInput ?? Data(), as: UTF8.self)
            let ticket = String(try #require(text.wholeMatch(of: #/\{"ticket":"([0-9a-f]{64})"\}/#)).1)
            #expect(!request.arguments.joined().contains(ticket))
            #expect(tickets.decide(ticketDigest: ConsentCrypto.digest(ticket), action: command.action, processID: getpid()) == .approve)
            return CommandResult(status: 0, stdout: Data(command.answer.utf8))
        }
        try await command.run(Self.client(runner, tickets: tickets), ConsentAction(text: command.action))
        #expect(runner.requests.map(\.arguments) == [command.words + ["--json", "--desktop", "--stdin"] + command.rest])
        #expect(runner.requests.map(\.timeout) == [command.timeout])
        #expect(tickets.count == 0)
    }

    @Test(arguments: commands.indices)
    func withoutAnActionItIsTheRunOfToday(_ index: Int) async throws {
        let command = Self.commands[index]
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(command.answer.utf8)) }
        try await command.run(Self.client(runner, tickets: nil), nil)
        #expect(runner.requests.map(\.arguments) == [command.words + ["--json"] + command.plainOptions + command.rest])
        #expect(runner.requests.map(\.timeout) == [command.timeout])
        #expect(runner.requests.map(\.standardInput) == [nil])
    }

    @Test(arguments: commands.indices)
    func theRunNeedsAClearAnswer(_ index: Int) async throws {
        let command = Self.commands[index]
        let action = try ConsentAction(text: command.action)
        let ends: [(@Sendable () throws -> CommandResult, VaultError)] = [
            ({ throw CommandRunnerError.timedOut }, .outcomeUnknown), ({ CommandResult(status: 9) }, .outcomeUnknown),
            ({ CommandResult(status: 0) }, .outcomeUnknown), ({ CommandResult(status: 0, stdout: Data("{}".utf8)) }, .outcomeUnknown),
            ({ Self.refusal("review_changed", "Run it again.") }, .reviewChanged),
            ({ Self.refusal("ticket_rejected", "Run it again.") }, .confirmationFailed),
        ]
        for (end, error) in ends {
            await #expect(throws: error) { try await command.run(Self.client(MockRunner { _ in try end() }), action) }
        }
        await #expect(throws: VaultError.confirmationFailed) {
            try await command.run(Self.client(MockRunner { _ in CommandResult(status: 0) }, tickets: nil), action)
        }
    }

    @Test func onlyAConfirmedPriceIsSent() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(#"{"status":"added","projectId":"prj_1","email":"alice@example.test"}"#.utf8)) }
        guard case .memberAdd(let member) = F.action(5) else { return }
        try await Self.client(runner).addCollaborator("alice@example.test", role: .viewer, toProject: "prj_1", priceConfirmed: true, reviewed: member)
        #expect(runner.requests.map(\.arguments) == [["member", "add", "--json", "--desktop", "--stdin", "--yes", "--role=viewer",
                                                      "--project=prj_1", "--", "alice@example.test"]])
    }

    /// CLI 0.18.0 and older: the option is refused, and the command runs as it always did.
    @Test func givingAccessGoesOnWithoutTheReview() async throws {
        let command = Self.commands[4]
        let runner = MockRunner { request in
            request.arguments.contains("--review") ? Self.unknown("--review") : CommandResult(status: 0, stdout: Data(command.answer.utf8))
        }
        let client = Self.client(runner)
        for _ in 0..<2 { try await command.run(client, try await command.review(client)) }
        let plain = ["org", "approve", "--json", "--yes"] + command.rest
        #expect(runner.requests.map(\.arguments) == [["org", "approve", "--json", "--review"] + command.rest, plain, plain])
        #expect(runner.requests.allSatisfy { $0.standardInput == nil })
    }

    /// A CLI that needs the consent and has no review gives nobody access.
    @Test func givingAccessEndsWhenTheCLIStillWantsAConsent() async throws {
        let command = Self.commands[4]
        let runner = MockRunner { request in
            request.arguments.contains("--review") ? Self.unknown("--review") : Self.refusal("approval_required", "Approve it in Relic Desktop.")
        }
        let client = Self.client(runner)
        let reviewed = try await command.review(client)
        #expect(reviewed == nil)
        await #expect(throws: VaultError.confirmationFailed) { try await command.run(client, reviewed) }
        #expect(runner.requests.map(\.arguments) == [["org", "approve", "--json", "--review"] + command.rest,
                                                     ["org", "approve", "--json", "--yes"] + command.rest])
    }

    @Test func protectingNeverHasAConsent() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(#"{"projectId":"prj_1","environment":"Production","isProtected":true}"#.utf8)) }
        guard case .accessUnprotect(let removal) = F.action(6) else { return }
        try await Self.client(runner).setProtection(true, of: EnvironmentAddress(projectID: "prj_1", environment: "Production"), reviewed: removal)
        #expect(runner.requests.map(\.arguments) == [["access", "protect", "--json", "--project=prj_1", "--environment=Production"]])
    }

    // MARK: The same refusal on both ways

    @Test func aRefusalIsTheSameFromTheReviewAndFromBothRuns() async throws {
        let taken = "GITHUB_TOKEN already exists in Development. Pass --override to replace it with the personal value."
        let cases: [(Int, CommandResult, VaultError)] = [
            (0, Self.refusal("failed", "User not found"), .invalidInput("User not found")),
            (0, Self.refusal("no_keys", "They have no keys."), .noKeys(detail: "They have no keys.")),
            (1, Self.refusal("failed", "Something else."), .commandFailed(status: 1, detail: "Something else.")),
            (1, Self.refusal("permission_denied", "Only the owner."), .readOnly(detail: "Only the owner.")),
            (2, Self.refusal("failed", "That isn't open."), .invalidInput("That isn't open.")),
            (3, Self.refusal("invalid_option", taken), .linkWouldReplace(variable: "GITHUB_TOKEN", place: "Development/Caf\u{E9}")),
            (3, Self.refusal("invalid_option", "No such field."), .invalidInput("No such field.")),
            (4, Self.refusal("invalid_option", "Not ready to approve: bob@example.test. Check `relic org waiting`."),
             .notFound(.waitingMember, detail: nil)),
            // Another sentence or another code is shown as the CLI wrote it.
            (4, Self.refusal("invalid_option", "Nobody is ready: bob@example.test."), .commandFailed(status: 1, detail: "Nobody is ready: bob@example.test.")),
            (4, Self.refusal("failed", "Not ready to approve: bob@example.test."), .commandFailed(status: 1, detail: "Not ready to approve: bob@example.test.")),
            (4, Self.refusal("permission_denied", "Only a manager."), .readOnly(detail: "Only a manager.")),
        ]
        for (index, result, error) in cases {
            let command = Self.commands[index], action = try ConsentAction(text: command.action)
            await #expect(throws: error) { _ = try await command.review(Self.client(MockRunner { _ in result })) }
            await #expect(throws: error) { try await command.run(Self.client(MockRunner { _ in result }), nil) }
            await #expect(throws: error) { try await command.run(Self.client(MockRunner { _ in result }), action) }
        }
    }

    /// The app locked before the ticket was made. The CLI's words about its input aren't about the form.
    @Test(arguments: commands.indices)
    func aRunWithoutATicketSaysSo(_ index: Int) async throws {
        struct Locking: CommandRunning {
            let tickets: ConsentTickets
            func run(_ request: CommandRequest) async throws -> CommandResult { CommandResult(status: 9) }
            func run(_ request: CommandRequest, lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
                tickets.removeAll()
                #expect(lateInput(getpid()) == nil)
                return ConsentCommandTests.refusal("invalid_option", "--stdin needs the ticket document.")
            }
        }
        let command = Self.commands[index], tickets = ConsentTickets()
        let action = try ConsentAction(text: command.action)
        await #expect(throws: VaultError.confirmationFailed) {
            try await command.run(Self.client(Locking(tickets: tickets), tickets: tickets), action)
        }
    }
}
