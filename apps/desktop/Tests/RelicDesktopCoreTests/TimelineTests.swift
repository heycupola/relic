import Foundation
import Testing
@testable import RelicDesktopCore

private let root = PlaceAddress(projectID: "prj_1", environment: "production")
private let inFolder = PlaceAddress(projectID: "prj_1", environment: "production", folder: "Web app")
/// 2026-01-31T12:00:00Z
private let then = Date(timeIntervalSince1970: 1_769_860_800)
private let at = "2026-01-31T12:00:00.000Z"

/// A client whose CLI ends with this text.
private func ending(_ status: Int32, stdout: String = "") -> (RelicCLIClient, MockRunner) {
    let runner = MockRunner { _ in CommandResult(status: status, stdout: Data(stdout.utf8), stderr: Data()) }
    return (RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                           support: CLIOptionSupport(), sessionSupport: SessionSupport()), runner)
}

private func refusing(_ code: String, _ message: String) -> RelicCLIClient {
    ending(1, stdout: String(decoding: ProjectFixtures.error(code, message), as: UTF8.self)).0
}

private func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]), as: UTF8.self)
}

/// A row that can be restored, as the CLI prints it.
private func row(_ key: String, _ status: String = "changed", _ changes: [String: Any] = [:]) -> [String: Any] {
    [
        "key": key, "keyAtTarget": key, "status": status, "isDeleted": status == "removed", "scope": "server", "valueType": "string",
        "changes": status == "changed" ? ["value"] : [], "restorable": true, "blockedReason": NSNull(), "unavailableReason": NSNull(),
        "target": ["version": 2, "replacedAt": at, "changeType": "updated", "scope": "server", "valueType": "string", "restorable": true],
        "versionHints": [],
    ].merging(changes) { $1 }
}

private func document(_ rows: [Any] = [], _ changes: [String: Any] = [:]) -> String {
    json([
        "projectId": "prj_1", "environment": "production", "folder": NSNull(), "at": at, "generatedAt": "2026-02-01T00:00:00.000Z",
        "retentionLimit": 50, "historyPurgedAt": NSNull(), "canRestore": true, "summary": [:], "secrets": rows,
    ].merging(changes) { $1 })
}

private func answer(_ rows: [[String: Any]], _ changes: [String: Any] = [:]) -> String {
    json(["projectId": "prj_1", "environment": "production", "folder": NSNull(), "at": at, "restored": rows].merging(changes) { $1 })
}

private func compare(_ rows: [Any]) async throws -> TimelineComparison {
    try await ending(0, stdout: document(rows)).0.timeline(of: root, at: then)
}

private let changed = TimelineRow(id: 0, key: "API_KEY", status: .changed, changes: [.value], version: 2, isRestorable: true)
private let removed = TimelineRow(id: 1, key: "OLD_KEY", status: .removed, isDeleted: true, version: 1, isRestorable: true)

@Suite("Timeline commands")
struct TimelineClientTests {
    // MARK: Arguments

    @Test func argumentsAreExact() async {
        let place = ["--project=prj_1", "--environment=production"], time = "--at=2026-01-31T12:00:00Z"
        let odd = TimelineRow(id: 3, key: "--yes", status: .changed, version: 1, isRestorable: true)
        let cases: [(call: @Sendable (RelicCLIClient) async throws -> Void, arguments: [String], timeout: TimeInterval)] = [
            ({ _ = try await $0.timeline(of: root, at: then) }, ["timeline", "--json"] + place + [time], 105),
            ({ _ = try await $0.timeline(of: inFolder, at: then.addingTimeInterval(0.9)) },
             ["timeline", "--json"] + place + ["--folder=Web app", time], 105),
            ({ try await $0.restoreTimeline([changed, removed], of: root, at: then) },
             ["timeline", "--json", "--yes"] + place + [time, "--restore=API_KEY,OLD_KEY"], 135),
            ({ try await $0.restoreTimeline([odd], of: inFolder, at: then) },
             ["timeline", "--json", "--yes"] + place + ["--folder=Web app", time, "--restore=--yes"], 135),
        ]
        for (call, arguments, timeout) in cases {
            let (client, runner) = ending(1)
            await #expect(throws: VaultError.self) { try await call(client) }
            #expect(runner.requests.map(\.arguments) == [arguments])
            #expect(runner.requests.first?.timeout == timeout)
            #expect(runner.requests.first?.stdoutLimit == 2 << 20)
            #expect(runner.requests.first?.standardInput == nil)
        }
    }

    @Test func aTimeThatIsNotInThePastRunsNothing() async throws {
        let (client, runner) = ending(0)
        let expected = VaultError.invalidInput("Choose a time in the past.")
        for time in [Date(timeIntervalSince1970: 0), Date(timeIntervalSince1970: 0.9), Date(timeIntervalSince1970: -86_400), .distantPast,
                     .distantFuture, Date().addingTimeInterval(3_600)] {
            await #expect(throws: expected) { _ = try await client.timeline(of: root, at: time) }
            await #expect(throws: expected) { try await client.restoreTimeline([changed], of: root, at: time) }
        }
        #expect(runner.requests.isEmpty)
        #expect(throws: expected) { try ProjectArguments.timeline(of: root, at: then, now: then) }
        #expect(try ProjectArguments.timeline(of: root, at: then, now: then.addingTimeInterval(0.5)).last == "--at=2026-01-31T12:00:00Z")
        #expect(try ProjectArguments.timeline(of: root, at: Date(timeIntervalSince1970: 1), now: then).last == "--at=1970-01-01T00:00:01Z")
    }

    @Test func aPlaceThatCannotBeSentRunsNothing() async {
        let (client, runner) = ending(0)
        for place in [PlaceAddress(projectID: "prj 1", environment: "production"), PlaceAddress(projectID: "prj_1", environment: ""),
                      PlaceAddress(projectID: "prj_1", environment: "production", folder: ""),
                      PlaceAddress(projectID: "prj_1", environment: "production", folder: "a\nb")] {
            await #expect(throws: VaultError.self) { _ = try await client.timeline(of: place, at: then) }
            await #expect(throws: VaultError.self) { try await client.restoreTimeline([changed], of: place, at: then) }
        }
        #expect(runner.requests.isEmpty)
    }

    static let keysThatCannotBeNamed = ["", " ", "A,B", "A@2", "@", "A*", "*", " A", "A ", "A\u{A0}", "\u{FEFF}A", "A\u{2028}", "A\nB", "A\u{0}",
                                        "A\u{301} ", String(repeating: "K", count: 1_025)]

    @Test func aListThatCannotBeSentRunsNothing() async throws {
        func arguments(_ keys: [String]) throws -> [String] { try ProjectArguments.restoreTimeline(keys, of: root, at: then) }
        for key in Self.keysThatCannotBeNamed {
            #expect(throws: VaultError.self, "\(key.debugDescription)") { try arguments(["A", key]) }
        }
        #expect(throws: VaultError.self) { try arguments([]) }
        #expect(throws: VaultError.self) { try arguments(["A", "A"]) }
        #expect(try arguments((0..<100).map { "K\($0)" }).last?.hasPrefix("--restore=K0,K1,") == true)
        #expect(throws: VaultError.invalidInput("A restore takes at most 100 secrets at a time.")) { try arguments((0..<101).map { "K\($0)" }) }
        #expect(try arguments(["my key", "a=b", "-x", "é"]).last == "--restore=my key,a=b,-x,é")
        let (client, runner) = ending(0)
        await #expect(throws: VaultError.self) { try await client.restoreTimeline([], of: root, at: then) }
        #expect(runner.requests.isEmpty)
    }

    // MARK: The comparison

    @Test func readsAComparison() async throws {
        let none: [String: Any] = ["restorable": false, "target": NSNull()]
        let rows = [
            row("API_KEY", "changed", ["changes": ["valueType", "value"]]),
            row("SCOPED", "changed", ["changes": ["scope"], "restorable": false, "blockedReason": "scope_change"]),
            row("OLD_KEY", "removed"),
            row("NEW_NAME", "renamed", ["keyAtTarget": "OLD_NAME", "restorable": false, "blockedReason": "renamed"]),
            row("LOST", "unavailable", none.merging(["keyAtTarget": NSNull(), "blockedReason": "unavailable", "unavailableReason": "version_gap"]) { $1 }),
            row("ADDED", "added", none.merging(["keyAtTarget": NSNull(), "blockedReason": "would_delete"]) { $1 }),
            row("SAME", "unchanged", none), row("SAME_2", "unchanged", none),
        ]
        let text = document(rows, ["historyPurgedAt": "2026-01-01T00:00:00.000Z", "canRestore": false, "retentionLimit": 10])
        let comparison = try await ending(0, stdout: text).0.timeline(of: root, at: then)
        #expect(comparison == TimelineComparison(
            projectID: "prj_1", environment: "production", at: then, canRestore: false, retentionLimit: 10,
            historyPurgedAt: Date(timeIntervalSince1970: 1_767_225_600), unchanged: 2, rows: [
                TimelineRow(id: 0, key: "API_KEY", status: .changed, changes: [.value, .type], version: 2, isRestorable: true),
                TimelineRow(id: 1, key: "SCOPED", status: .changed, changes: [.scope], version: 2, blocked: .scopeChange),
                TimelineRow(id: 2, key: "OLD_KEY", status: .removed, isDeleted: true, version: 2, isRestorable: true),
                TimelineRow(id: 3, key: "NEW_NAME", nameThen: "OLD_NAME", status: .renamed, version: 2, blocked: .renamed),
                TimelineRow(id: 4, key: "LOST", status: .unavailable, blocked: .unavailable, unavailable: .versionGap),
                TimelineRow(id: 5, key: "ADDED", status: .added, blocked: .wouldDelete),
            ]))
        #expect(try await compare([]) == TimelineComparison(projectID: "prj_1", environment: "production", at: then))
        let folder = try await ending(0, stdout: document([], ["folder": "Web app"])).0.timeline(of: inFolder, at: then)
        #expect(folder.folder == "Web app")
    }

    /// `generatedAt` is another one each time.
    @Test func twoAnswersAboutOneStateAreEqual() async throws {
        let first = try await compare([row("API_KEY")])
        let later = try await ending(0, stdout: document([row("API_KEY")], ["generatedAt": "2026-02-02T00:00:00.000Z"])).0.timeline(of: root, at: then)
        #expect(first == later)
        for other in [[row("API_KEY", "changed", ["target": ["version": 3]])], [row("API_KEY"), row("SAME", "unchanged")], [row("API_KEY", "removed")]] {
            #expect(try await compare(other) != first)
        }
    }

    @Test func anAnswerAboutSomethingElseIsRefused() async {
        let bad: [[String: Any]] = [
            ["projectId": "prj_2"], ["environment": "dev"], ["environment": "Production"], ["folder": "Web app"], ["at": "2026-01-31T12:00:00.001Z"],
            ["at": "2026-01-31T12:00:00Z"], ["retentionLimit": -1], ["retentionLimit": "50"], ["historyPurgedAt": "yesterday"],
            ["canRestore": NSNull()], ["secrets": NSNull()], ["secrets": ["x"]], ["secrets": [row("A", "odd")]],
        ]
        for text in ["", "{}"] + bad.map({ document([], $0) }) {
            await #expect(throws: VaultError.invalidOutput, "\(text)") { _ = try await ending(0, stdout: text).0.timeline(of: root, at: then) }
        }
        for text in [document(), document([], ["folder": "web app"])] {
            await #expect(throws: VaultError.invalidOutput) { _ = try await ending(0, stdout: text).0.timeline(of: inFolder, at: then) }
        }
    }

    @Test func aComparisonHasALimit() async throws {
        func rows(_ count: Int) -> [Any] { (0..<count).map { row("K\($0)") } }
        #expect(try await compare(rows(500)).rows.count == 500)
        await #expect(throws: VaultError.invalidOutput) { _ = try await compare(rows(501)) }
        let runner = MockRunner { _ in throw CommandRunnerError.outputLimitExceeded }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in [:] })
        await #expect(throws: VaultError.outputTooLarge) { _ = try await client.timeline(of: root, at: then) }
        await #expect(throws: VaultError.outcomeUnknown) { try await client.restoreTimeline([changed], of: root, at: then) }
    }

    @Test func aRowThatBreaksARuleIsCounted() async throws {
        let bad: [Any] = [
            row("A", "odd"), row(""), row(" \u{200B}"), row("A", "changed", ["changes": ["value", "color"]]), row("A", "changed", ["changes": []]),
            row("A", "changed", ["isDeleted": NSNull()]), row("A", "changed", ["target": ["version": 1.5]]), row("A", "changed", ["key": 1]), "x",
        ]
        let comparison = try await compare(bad + [row("GOOD"), row("SAME", "unchanged")])
        #expect(comparison.omitted == bad.count && comparison.unchanged == 1)
        #expect(comparison.rows == [TimelineRow(id: 0, key: "GOOD", status: .changed, changes: [.value], version: 2, isRestorable: true)])
    }

    @Test func aReasonOfANewerCLIIsAnotherOne() async throws {
        let comparison = try await compare([
            row("A", "changed", ["restorable": false, "blockedReason": "moon"]), row("B", "unavailable", ["unavailableReason": "moon"]),
            row("C", "unavailable"),
        ])
        #expect(comparison.rows.map(\.blocked) == [.other, nil, nil])
        #expect(comparison.rows.map(\.unavailable) == [nil, .other, .other])
        #expect(comparison.rows.allSatisfy { !$0.isRestorable })
    }

    @Test func offersOnlyWhatTheCLIRestoresByName() async throws {
        #expect(try await compare([row("A")]).rows.first?.isRestorable == true)
        #expect(try await compare([row("A", "removed")]).rows.first?.isRestorable == true)
        let changes: [(String, [String: Any])] = [
            ("changed", ["restorable": false]), ("changed", ["target": NSNull()]), ("changed", ["target": ["version": 0]]),
            ("changed", ["blockedReason": "retired_key"]), ("changed", ["keyAtTarget": NSNull()]), ("changed", ["keyAtTarget": "B"]),
            ("removed", ["blockedReason": "name_in_use"]), ("renamed", [:]), ("unavailable", [:]), ("added", [:]),
        ]
        for (status, changes) in changes {
            #expect(try await compare([row("A", status, changes)]).rows.map(\.isRestorable) == [false], "\(status) \(changes)")
        }
        // Another spelling of the same text.
        #expect(try await compare([row("\u{E9}", "changed", ["keyAtTarget": "e\u{301}"])]).rows.map(\.isRestorable) == [false])
        for key in Self.keysThatCannotBeNamed where VaultListDecoder.hasVisibleScalar(key) {
            #expect(try await compare([row(key)]).rows.map(\.isRestorable) == [false], "\(key.debugDescription)")
        }
        #expect(try await compare([row("my key"), row("a=b"), row("--yes")]).rows.allSatisfy(\.isRestorable))
    }

    /// The CLI takes the first row that had the name, whatever the app shows.
    @Test func aNameOfTwoRowsIsNotOffered() async throws {
        func offered(_ rows: [Any]) async throws -> [Bool] { try await compare(rows).rows.map(\.isRestorable) }
        #expect(try await offered([row("A"), row("A", "removed"), row("B")]) == [false, false, true])
        #expect(try await offered([row("A", "removed"), row("A", "removed")]) == [false, false])
        #expect(try await offered([row("A"), row("B", "changed", ["keyAtTarget": "A"])]) == [false, false])
        // Also when the app can't read the other one.
        #expect(try await offered([row("A"), row("A", "removed", ["isDeleted": 1])]) == [false])
        // These are never matched.
        #expect(try await offered([row("A"), row("B", "renamed", ["keyAtTarget": "A"]), row("A", "added", ["keyAtTarget": NSNull()])]) == [true, false, false])
        #expect(try await offered([row("\u{E9}"), row("e\u{301}")]) == [true, true])
    }

    @Test func aRefusedComparisonSaysWhy() async {
        let cases: [(code: String, message: String, error: VaultError)] = [
            ("invalid_option", "--at must be a time in the past", .invalidInput("Choose an earlier time.")),
            ("invalid_option", "The target time must be a valid time in the past", .invalidInput("Choose an earlier time.")),
            ("invalid_option", "--at is not a valid time: x\u{202E}", .commandFailed(status: 1, detail: "--at is not a valid time: x")),
            ("invalid_option", "unknown option '--at'", .unsupportedCLI),
            ("invalid_option", "Unexpected argument: timeline", .unsupportedCLI),
            ("environment_not_found", "Environment not found", .notFound(.environment, detail: "Environment not found")),
            ("folder_not_found", #"Folder "x" not found in dev."#, .notFound(.folder, detail: #"Folder "x" not found in dev."#)),
            ("project_inaccessible", "This project is archived", .readOnly(detail: "This project is archived")),
            ("failed", "This location has more than 500 secrets, including deleted ones. Time travel cannot compare it in one request.",
             .commandFailed(status: 1, detail: "This location has more than 500 secrets, including deleted ones. Time travel cannot compare it in one request.")),
            ("not_logged_in", "Not logged in.", .signedOut(detail: "Not logged in.")),
        ]
        for (code, message, error) in cases {
            await #expect(throws: error) { _ = try await refusing(code, message).timeline(of: root, at: then) }
        }
    }

    // MARK: The restore

    private static var good: [[String: Any]] { [
        ["key": "API_KEY", "version": 2, "wasDeleted": false, "explicit": false],
        ["key": "OLD_KEY", "version": 1, "wasDeleted": true, "explicit": false],
    ] }

    @Test func theAnswerOfARestoreIsChecked() async throws {
        func restore(_ text: String, of place: PlaceAddress = root) async throws {
            try await ending(0, stdout: text).0.restoreTimeline([changed, removed], of: place, at: then)
        }
        try await restore(answer(Self.good))
        try await restore(answer(Self.good.reversed()))
        try await restore(answer(Self.good, ["folder": "Web app"]), of: inFolder)

        func with(_ change: [String: Any]) -> String { answer([Self.good[0].merging(change) { $1 }, Self.good[1]]) }
        let bad = [
            "", "{}", document(), answer([]), answer([Self.good[0]]), answer(Self.good + [Self.good[0]]), answer([Self.good[0], Self.good[0]]),
            with(["key": "OTHER"]), with(["version": 3]), with(["wasDeleted": true]), with(["explicit": true]), with(["version": NSNull()]),
            answer(Self.good, ["projectId": "prj_2"]), answer(Self.good, ["environment": "dev"]), answer(Self.good, ["folder": "Web app"]),
            answer(Self.good, ["at": "2026-01-31T12:00:01.000Z"]),
        ]
        for text in bad {
            await #expect(throws: VaultError.outcomeUnknown, "\(text)") { try await restore(text) }
        }
    }

    static let restoreRefusals: [(code: String, message: String, error: VaultError)] = [
        ("invalid_option", "Cannot restore ADDED: created since then; a restore never deletes it.", .reviewChanged),
        ("invalid_option", "API_KEY is unchanged since 2026-01-31T12:00:00.000Z; nothing to restore.", .reviewChanged),
        ("invalid_option", "API_KEY is not in production at 2026-01-31T12:00:00.000Z.", .reviewChanged),
        ("invalid_option", "The state of A at 2026-01-31T12:00:00.000Z is unavailable: x. Pick a version explicitly with --restore A@<version> (retained: v1).", .reviewChanged),
        ("invalid_option", "A selected secret is not in this location", .reviewChanged),
        ("failed", "API_KEY changed after the plan was made. Review the timeline again; nothing was restored.", .reviewChanged),
        ("failed", "The project key changed. Reload the project and try again.", .reviewChanged),
        ("failed", "Cannot restore API_KEY: version 9 is not retained. Nothing was restored.", .reviewChanged),
        ("failed", "Cannot restore not logged in: another secret now uses its name. Nothing was restored.", .reviewChanged),
        ("invalid_option", "--at must be a time in the past", .invalidInput("Choose an earlier time.")),
        ("invalid_option", "unknown option '--restore'", .unsupportedCLI),
        ("permission_denied", "Only the project owner can restore secrets. This project is shared with you as read-only.",
         .readOnly(detail: "Only the project owner can restore secrets. This project is shared with you as read-only.")),
        // CLI 0.16.1.
        ("invalid_option", "Only the project owner can restore secrets. This project is shared with you as read-only.",
         .readOnly(detail: "Only the project owner can restore secrets. This project is shared with you as read-only.")),
        ("plan_required", "Your account has no active plan, so it is read-only.",
         .planRequired(detail: "Your account has no active plan, so it is read-only.", upgradeURL: nil)),
        ("folder_not_found", "Folder not found.", .notFound(.folder, detail: "Folder not found.")),
        ("failed", "This location has too much history to compare in one request. Narrow it with a folder.",
         .commandFailed(status: 1, detail: "This location has too much history to compare in one request. Narrow it with a folder.")),
        ("network", "The request timed out.", .outcomeUnknown),
    ]

    @Test(arguments: restoreRefusals.indices)
    func aRefusedRestoreSaysWhy(_ index: Int) async {
        let (code, message, error) = Self.restoreRefusals[index]
        await #expect(throws: error) { try await refusing(code, message).restoreTimeline([changed], of: root, at: then) }
    }

    @Test func aRestoreWithoutAnAnswerIsUnknown() async {
        await #expect(throws: VaultError.outcomeUnknown) { try await ending(9).0.restoreTimeline([changed], of: root, at: then) }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: MockRunner { _ in throw CommandRunnerError.timedOut },
                                    environment: { _ in [:] })
        await #expect(throws: VaultError.outcomeUnknown) { try await client.restoreTimeline([changed], of: root, at: then) }
        await #expect(throws: VaultError.timedOut) { _ = try await client.timeline(of: root, at: then) }
    }
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let vault: VaultStore
    let store: ProjectStore
    let prompt = MockAuthenticator()

    init(isArchived: Bool = false, canEdit: Bool = true, isRestricted: Bool? = false) async {
        let project = Project(id: "prj_1", name: ListedName("Shop"), isArchived: isArchived, canEdit: canEdit, environments: [
            ProjectEnvironment(id: "env_1", name: ListedName("production"), folders: [ProjectFolder(id: "fld_1", name: ListedName("Web app"))]),
        ], isRestricted: isRestricted)
        let client = MockProjectClient(projects: [project])
        self.client = client
        let items = MockVaultClient()
        vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: prompt, clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        await client.resetCalls()
    }

    func holding(_ call: String) async { while await !client.isHolding(call) { await Task.yield() } }
    var calls: [String] { get async { await client.calls } }
    var broughtBack: Bool { get async { await client.calls.contains { $0.hasPrefix("bring back") } } }
}

@MainActor
@Suite("Timeline in the store")
struct TimelineStoreTests {
    private let shown = ProjectFixtures.comparison()

    @Test func aComparisonChangesNothing() async throws {
        let setup = await Setup(), store = setup.store
        #expect(try await store.timeline(of: "env_1", at: shown.at) == shown)
        #expect(try await store.timeline(of: "env_1", folder: "fld_1", at: shown.at) == shown)
        #expect(await setup.calls == ["timeline production 1700000000", "timeline production/Web app 1700000000"])
        #expect(!store.isChanging && setup.prompt.calls == 0)

        await setup.client.resetCalls()
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) { _ = try await store.timeline(of: "env_1", folder: "fld_9", at: shown.at) }
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { _ = try await store.timeline(of: "env_9", at: shown.at) }
        await #expect(throws: VaultError.invalidInput("Choose a time in the past.")) { _ = try await store.timeline(of: "env_1", at: .distantFuture) }
        #expect(await setup.calls.isEmpty)

        await setup.client.setComparison(.failure(.notFound(.environment, detail: nil)))
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { _ = try await store.timeline(of: "env_1", at: shown.at) }
        #expect(await setup.calls == ["timeline production 1700000000", "project prj_1"])
    }

    @Test func aLockEndsAComparison() async {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("timeline")
        let loading = Task { try await store.timeline(of: "env_1", at: shown.at) }
        await setup.holding("timeline")
        setup.vault.lock()
        await setup.client.release("timeline")
        await #expect(throws: VaultError.locked) { _ = try await loading.value }
        await #expect(throws: VaultError.locked) { _ = try await store.timeline(of: "env_1", at: shown.at) }
        await #expect(throws: VaultError.locked) { _ = try await store.restoreTimeline([0], from: shown, of: "env_1") }
    }

    @Test func aRestoreComparesAgainAndLoadsTheSecrets() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("bring back")
        let running = Task { try await store.restoreTimeline([1, 0], from: shown, of: "env_1") }
        await setup.holding("bring back")
        await #expect(throws: VaultError.busy) { _ = try await store.timeline(of: "env_1", at: shown.at) }
        await #expect(throws: VaultError.busy) { _ = try await store.restoreTimeline([0], from: shown, of: "env_1") }
        await setup.client.release("bring back")
        #expect(try await running.value == 2)
        let calls = await setup.calls
        #expect(calls.prefix(2) == ["timeline production 1700000000", "bring back production 1700000000 API_KEY,OLD_KEY"])
        #expect(calls.dropFirst(2).sorted() == ["report prj_1", "secrets production"])

        await setup.client.resetCalls()
        #expect(try await store.restoreTimeline([1], from: shown, of: "env_1", folder: "fld_1") == 1)
        #expect(await setup.calls.prefix(2) == ["timeline production/Web app 1700000000", "bring back production/Web app 1700000000 OLD_KEY"])
        #expect(setup.prompt.calls == 0)
    }

    @Test func anOpenHistoryIsLoadedAgain() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadHistory(of: SecretRef(environmentID: "env_1", key: "API_KEY"))
        await setup.client.resetCalls()
        _ = try await store.restoreTimeline([0], from: shown, of: "env_1")
        #expect(await setup.calls.last == "history API_KEY")
    }

    @Test func aRestoreThatCannotRunRunsNothing() async throws {
        let setup = await Setup(), store = setup.store
        for rows in [[], [2], [0, 2], [0, 9]] as [Set<TimelineRow.ID>] {
            do {
                _ = try await store.restoreTimeline(rows, from: shown, of: "env_1")
                Issue.record("did not throw for \(rows)")
            } catch {
                guard case .invalidInput = error as? VaultError else { Issue.record("threw \(error)"); return }
            }
        }
        let many = TimelineComparison(projectID: "prj_1", environment: "production", at: shown.at, rows: (0..<101).map {
            TimelineRow(id: $0, key: "K\($0)", status: .changed, changes: [.value], version: 1, isRestorable: true)
        })
        await #expect(throws: VaultError.invalidInput("A restore takes at most 100 secrets at a time.")) {
            _ = try await store.restoreTimeline(Set(0..<101), from: many, of: "env_1")
        }
        await #expect(throws: VaultError.readOnly(detail: nil)) {
            _ = try await store.restoreTimeline([0], from: ProjectFixtures.comparison(canRestore: false), of: "env_1")
        }
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) {
            _ = try await store.restoreTimeline([0], from: shown, of: "env_1", folder: "fld_9")
        }
        #expect(await setup.calls.isEmpty)
        for setup in [await Setup(isArchived: true), await Setup(canEdit: false), await Setup(isRestricted: true)] {
            await #expect(throws: VaultError.readOnly(detail: nil)) { _ = try await setup.store.restoreTimeline([0], from: shown, of: "env_1") }
            #expect(await setup.calls.isEmpty)
        }
        await setup.client.setComparison(.success(many))
        #expect(try await store.restoreTimeline(Set(0..<100), from: many, of: "env_1") == 100)
    }

    /// What is restored is what the sheet showed.
    @Test func anotherStateRestoresNothing() async {
        let setup = await Setup()
        for now in [ProjectFixtures.comparison(version: 3), ProjectFixtures.comparison(unchanged: 4), ProjectFixtures.comparison(canRestore: false),
                    TimelineComparison(projectID: "prj_1", environment: "production", at: shown.at)] {
            await setup.client.resetCalls()
            await setup.client.setComparison(.success(now))
            await #expect(throws: VaultError.reviewChanged) { _ = try await setup.store.restoreTimeline([1], from: shown, of: "env_1") }
            #expect(await !setup.broughtBack)
            #expect(await setup.calls.contains("secrets production"))
        }
        await setup.client.setComparison(.failure(.network(detail: nil)))
        await #expect(throws: VaultError.network(detail: nil)) { _ = try await setup.store.restoreTimeline([1], from: shown, of: "env_1") }
        #expect(await !setup.broughtBack)
    }

    @Test func aLockBetweenTheTwoRunsRestoresNothing() async {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("timeline")
        let running = Task { try await store.restoreTimeline([0], from: shown, of: "env_1") }
        await setup.holding("timeline")
        setup.vault.lock()
        await setup.vault.unlock()
        await setup.client.release("timeline")
        await #expect(throws: VaultError.locked) { _ = try await running.value }
        #expect(await !setup.broughtBack)
    }

    @Test func aFailedRestoreLoadsTheProjectAndTheSecrets() async {
        let setup = await Setup()
        for error in [VaultError.reviewChanged, .outcomeUnknown, .planRequired(detail: "x", upgradeURL: nil), .notFound(.folder, detail: nil)] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { _ = try await setup.store.restoreTimeline([0], from: shown, of: "env_1") }
            #expect(await setup.calls.sorted() == ["bring back production 1700000000 API_KEY", "project prj_1", "report prj_1", "secrets production",
                                                   "timeline production 1700000000"])
        }
    }
}
