import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Project commands")
struct ProjectClientTests {
    typealias Call = @Sendable (RelicCLIClient) async throws -> Void

    private static let root = ProjectFixtures.secret
    private static let inFolder = ProjectFixtures.folderSecret
    private static let production = ProjectFixtures.environment

    private func client(_ runner: MockRunner, support: CLIOptionSupport = CLIOptionSupport()) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner,
                       environment: { _ in ["PATH": "/usr/bin"] }, support: support, sessionSupport: SessionSupport())
    }

    private func requests(answering json: String = "{}", _ call: Call) async -> [CommandRequest] {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(json.utf8)) }
        try? await call(client(runner))
        return runner.requests
    }

    // MARK: Arguments

    static let argumentCases: [(call: Call, arguments: [String], timeout: TimeInterval)] = [
        ({ _ = try await $0.listProjects() }, ["projects", "--json"], 180),
        ({ _ = try await $0.loadProject("prj_1") }, ["projects", "--json", "--project=prj_1"], 105),
        ({ _ = try await $0.listSecrets(in: production) },
         ["secrets", "--json", "--details", "--project=prj_1", "--environment=production"], 75),
        ({ _ = try await $0.rotationReport(forProject: "prj_1") }, ["rotation", "status", "--json", "--project=prj_1"], 45),
        ({ _ = try await $0.secretValue(root) },
         ["secrets", "get", "--json", "--audit", "--project=prj_1", "--environment=production", "--", "API_KEY"], 165),
        ({ _ = try await $0.secretValue(inFolder) },
         ["secrets", "get", "--json", "--audit", "--project=prj_1", "--environment=production", "--folder=Web app", "--", "API_KEY"], 165),
        ({ _ = try await $0.history(of: inFolder) },
         ["history", "--json", "--project=prj_1", "--environment=production", "--folder=Web app", "--", "API_KEY"], 45),
        ({ _ = try await $0.value(ofVersion: 3, of: root) },
         ["history", "--json", "--reveal", "--yes", "--version=3", "--audit", "--project=prj_1", "--environment=production",
          "--", "API_KEY"], 105),
        ({ _ = try await $0.setSecret(root, to: SecretValue("v"), scope: nil, type: nil, replacing: true) },
         ["secrets", "set", "--json", "--project=prj_1", "--environment=production", "--", "API_KEY"], 195),
        ({ _ = try await $0.setSecret(inFolder, to: SecretValue("v"), scope: .client, type: nil, replacing: true) },
         ["secrets", "set", "--json", "--project=prj_1", "--environment=production", "--folder=Web app",
          "--scope=client", "--", "API_KEY"], 195),
        ({ _ = try await $0.setSecret(root, to: SecretValue("v"), scope: .server, type: nil, replacing: false) },
         ["secrets", "set", "--json", "--create-only", "--project=prj_1", "--environment=production", "--scope=server",
          "--", "API_KEY"], 195),
        ({ _ = try await $0.setScope(.server, of: root) },
         ["secrets", "scope", "--json", "--project=prj_1", "--environment=production", "--", "API_KEY", "server"], 105),
        ({ _ = try await $0.setScope(.shared, of: inFolder) },
         ["secrets", "scope", "--json", "--project=prj_1", "--environment=production", "--folder=Web app",
          "--", "API_KEY", "shared"], 105),
        ({ try await $0.deleteSecret(inFolder) },
         ["secrets", "delete", "--json", "--yes", "--project=prj_1", "--environment=production", "--folder=Web app",
          "--", "API_KEY"], 105),
        ({ _ = try await $0.restoreSecret(root, toVersion: 3) },
         ["rollback", "--json", "--yes", "--to=3", "--project=prj_1", "--environment=production", "--", "API_KEY"], 75),
        ({ try await $0.setRotationPolicy(.secret(inFolder), everyDays: 30) },
         ["rotation", "set", "--json", "--every=30", "--project=prj_1", "--environment=production", "--folder=Web app",
          "--", "API_KEY"], 105),
        ({ try await $0.setRotationPolicy(.secret(root), everyDays: nil) },
         ["rotation", "clear", "--json", "--project=prj_1", "--environment=production", "--", "API_KEY"], 105),
        ({ try await $0.setRotationPolicy(.environment(production), everyDays: 3_650) },
         ["rotation", "set", "--json", "--every=3650", "--project=prj_1", "--environment=production"], 105),
        ({ try await $0.setRotationPolicy(.environment(production), everyDays: nil) },
         ["rotation", "clear", "--json", "--project=prj_1", "--environment=production"], 105),
        ({ _ = try await $0.createEnvironment(named: " staging ", inProject: "prj_1") },
         ["environment", "create", "--json", "--project=prj_1", "--", "staging"], 45),
        ({ try await $0.renameEnvironment("env_1", inProject: "prj_1", to: "live") },
         ["environment", "rename", "--json", "--project=prj_1", "--", "env_1", "live"], 75),
        ({ try await $0.deleteEnvironment("env_1", inProject: "prj_1") },
         ["environment", "delete", "--json", "--yes", "--project=prj_1", "--", "env_1"], 75),
        ({ _ = try await $0.createFolder(named: "API", inEnvironment: "env_1", project: "prj_1") },
         ["folder", "create", "--json", "--project=prj_1", "--environment=env_1", "--", "API"], 75),
        ({ try await $0.renameFolder("fld_1", inEnvironment: "env_1", project: "prj_1", to: "API") },
         ["folder", "rename", "--json", "--project=prj_1", "--environment=env_1", "--", "fld_1", "API"], 105),
        ({ try await $0.deleteFolder("fld_1", inEnvironment: "env_1", project: "prj_1") },
         ["folder", "delete", "--json", "--yes", "--project=prj_1", "--environment=env_1", "--", "fld_1"], 105),
        ({ _ = try await $0.createProject(named: "Shop", in: nil, priceConfirmed: false) },
         ["project", "create", "--json", "--", "Shop"], 105),
        ({ _ = try await $0.createProject(named: "Shop", in: OrganizationPlacement(organizationID: "org_1", access: .editor),
                                          priceConfirmed: true) },
         ["project", "create", "--json", "--yes", "--org=org_1", "--access=editor", "--", "Shop"], 105),
        ({ try await $0.renameProject("prj_1", to: "Store") }, ["project", "rename", "--json", "--", "prj_1", "Store"], 105),
        ({ try await $0.archiveProject("prj_1") }, ["project", "archive", "--json", "--yes", "--", "prj_1"], 105),
        ({ try await $0.unarchiveProject("prj_1", priceConfirmed: false) },
         ["project", "unarchive", "--json", "--", "prj_1"], 105),
        ({ try await $0.unarchiveProject("prj_1", priceConfirmed: true) },
         ["project", "unarchive", "--json", "--yes", "--", "prj_1"], 105),
        ({ _ = try await $0.account() }, ["whoami", "--json"], 45),
        ({ _ = try await $0.listOrganizations() }, ["org", "list", "--json"], 45),
        ({ try await $0.moveProject("prj_1", to: OrganizationPlacement(organizationID: "org_1")) },
         ["project", "move", "--json", "--yes", "--org=org_1", "--", "prj_1"], 135),
        ({ try await $0.setOrganizationAccess(.none, ofProject: "prj_1") },
         ["project", "access", "--json", "--", "prj_1", "none"], 105),
    ]

    @Test(arguments: argumentCases.indices)
    func argumentsAreExact(_ index: Int) async throws {
        let (call, arguments, timeout) = Self.argumentCases[index]
        let sent = await requests(call)
        #expect(sent.map(\.arguments) == [arguments])
        let request = try #require(sent.first)
        #expect(request.timeout == timeout)
        #expect(request.workingDirectory.path == "/")
        #expect(request.executableURL.path == Fixtures.executable.resolvedPath)
        #expect(request.environment == ["PATH": "/usr/bin"])
        #expect((request.standardInput != nil) == (arguments.prefix(2) == ["secrets", "set"]))
    }

    @Test func namesThatLookLikeOptionsStayText() async throws {
        let odd = SecretAddress(projectID: "prj_1", environment: "--json", folder: "-f=x", key: "--yes")
        let get = await requests { _ = try await $0.secretValue(odd) }
        #expect(get.map(\.arguments) == [
            ["secrets", "get", "--json", "--audit", "--project=prj_1", "--environment=--json", "--folder=-f=x", "--", "--yes"],
        ])
        let scope = await requests { _ = try await $0.setScope(.client, of: odd) }
        #expect(scope.map(\.arguments) == [
            ["secrets", "scope", "--json", "--project=prj_1", "--environment=--json", "--folder=-f=x", "--", "--yes", "client"],
        ])
        let create = await requests { _ = try await $0.createProject(named: "--yes", in: nil, priceConfirmed: false) }
        #expect(create.map(\.arguments) == [["project", "create", "--json", "--", "--yes"]])
        let archive = await requests { try await $0.archiveProject("--org") }
        #expect(archive.map(\.arguments) == [["project", "archive", "--json", "--yes", "--", "--org"]])
    }

    // MARK: Refusals

    private static let badID = "That isn't a valid reference."
    private static let badKey = "This secret's name is empty, too long or has control characters."
    private static let keyRule = "Use only letters, digits and underscores, at most 100, and don't start with a digit."
    private static let long = String(repeating: "n", count: 1_025)

    private static func address(project: String = "prj_1", environment: String = "production", folder: String? = nil,
                                key: String = "K") -> SecretAddress {
        SecretAddress(projectID: project, environment: environment, folder: folder, key: key)
    }

    private static func unnamed(_ kind: String) -> String {
        "This \(kind)'s name is empty, too long or has control characters. Rename it first."
    }

    static let refusals: [(call: Call, message: String)] = [
        ({ _ = try await $0.loadProject("a b") }, badID),
        ({ _ = try await $0.loadProject("") }, badID),
        ({ try await $0.archiveProject("prj/1") }, badID),
        ({ try await $0.moveProject("prj_1", to: OrganizationPlacement(organizationID: "Acme Inc")) }, badID),
        ({ try await $0.deleteFolder("fld_1", inEnvironment: "production env", project: "prj_1") }, badID),
        ({ _ = try await $0.rotationReport(forProject: String(repeating: "a", count: 129)) }, badID),
        ({ _ = try await $0.listSecrets(in: EnvironmentAddress(projectID: "prj_1", environment: "")) }, unnamed("environment")),
        ({ _ = try await $0.secretValue(address(environment: "a\0b")) }, unnamed("environment")),
        ({ _ = try await $0.secretValue(address(environment: long)) }, unnamed("environment")),
        ({ _ = try await $0.secretValue(address(folder: "")) }, unnamed("folder")),
        ({ try await $0.deleteSecret(address(folder: "a\u{1B}[0m")) }, unnamed("folder")),
        ({ _ = try await $0.secretValue(address(key: "a\nb")) }, badKey),
        ({ _ = try await $0.history(of: address(key: long)) }, badKey),
        ({ _ = try await $0.setScope(.server, of: address(key: "")) }, badKey),
        ({ _ = try await $0.setScope(.server, of: address(key: "a\nb")) }, badKey),
        ({ _ = try await $0.setScope(.server, of: address(folder: "")) }, unnamed("folder")),
        ({ _ = try await $0.setScope(.server, of: address(project: "a b")) }, badID),
        ({ try await $0.setRotationPolicy(.secret(address(key: "")), everyDays: 30) }, badKey),
        ({ try await $0.setRotationPolicy(.secret(address(key: "")), everyDays: nil) }, badKey),
        ({ try await $0.setRotationPolicy(.secret(address()), everyDays: 0) }, "Choose between 1 and 3650 days."),
        ({ try await $0.setRotationPolicy(.environment(production), everyDays: 3_651) }, "Choose between 1 and 3650 days."),
        ({ _ = try await $0.restoreSecret(address(), toVersion: 0) }, "That isn't a valid version."),
        ({ _ = try await $0.value(ofVersion: 0, of: address()) }, "That isn't a valid version."),
        ({ try await $0.unarchiveProject("prj/1", priceConfirmed: true) }, badID),
        ({ _ = try await $0.setSecret(address(key: "1KEY"), to: SecretValue("v"), scope: nil, type: nil, replacing: true) }, keyRule),
        ({ _ = try await $0.setSecret(address(key: "MY-KEY"), to: SecretValue("v"), scope: nil, type: nil, replacing: true) }, keyRule),
        ({ _ = try await $0.setSecret(address(key: "É"), to: SecretValue("v"), scope: nil, type: nil, replacing: true) }, keyRule),
        ({ _ = try await $0.setSecret(address(key: ""), to: SecretValue("v"), scope: nil, type: nil, replacing: true) }, keyRule),
        ({ _ = try await $0.setSecret(address(key: String(repeating: "K", count: 101)), to: SecretValue("v"), scope: nil, type: nil, replacing: true) }, keyRule),
        ({ _ = try await $0.setSecret(address(), to: SecretValue(""), scope: nil, type: nil, replacing: true) }, "Enter a value."),
        ({ _ = try await $0.setSecret(address(), to: SecretValue(String(repeating: "x", count: 10_001)), scope: nil, type: nil, replacing: true) },
         "Values can be at most 10000 characters."),
        ({ _ = try await $0.setSecret(address(), to: SecretValue(String(repeating: "\u{1F511}", count: 5_001)), scope: nil, type: nil, replacing: true) },
         "Values can be at most 10000 characters."),
        ({ _ = try await $0.setSecret(address(), to: SecretValue("\u{FEFF}v"), scope: nil, type: nil, replacing: true) },
         "The value starts with an invisible byte order mark. Remove it and try again."),
        ({ _ = try await $0.createEnvironment(named: " \n", inProject: "prj_1") }, "Enter a name."),
        ({ try await $0.renameProject("prj_1", to: "a\nb") }, "Names can't contain line breaks or control characters."),
        ({ try await $0.renameProject("prj_1", to: "a\u{202E}b") }, "Names can't contain line breaks or control characters."),
        ({ _ = try await $0.createFolder(named: String(repeating: "n", count: 201), inEnvironment: "env_1", project: "prj_1") },
         "Names can be at most 200 characters."),
    ]

    @Test(arguments: refusals.indices)
    func refusalsNeverStartAProcess(_ index: Int) async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data("{}".utf8)) }
        let (call, message) = Self.refusals[index]
        await #expect(throws: VaultError.invalidInput(message)) {
            try await call(client(runner))
        }
        #expect(runner.requests.isEmpty)
    }

    @Test func untrustedExecutableNeverRuns() async {
        let runner = MockRunner { _ in CommandResult(status: 0) }
        let changed = RelicCLIClient(trusted: Fixtures.executable,
                                     verify: { _ throws(ExecutableTrustError) in throw .changedSinceTrusted }, runner: runner)
        await #expect(throws: VaultError.untrustedExecutable(.changedSinceTrusted)) {
            try await changed.deleteSecret(Self.root)
        }
        #expect(runner.requests.isEmpty)
    }

    // MARK: Values on stdin

    private static let written = #"{"status":"created","projectId":"prj_1","environment":"production","folder":null,"key":"API_KEY","scope":"shared"}"#

    @Test(arguments: [
        ("synthetic", "synthetic\n"),
        ("ends in newline\n", "ends in newline\n\n"),
        ("ends in crlf\r\n", "ends in crlf\r\n\n"),
        // One `\n` would make this `\r\n`, and the CLI would remove both.
        ("ends in cr\r", "ends in cr\r\r\n"),
        (" ключ 🔑 e\u{301} ", " ключ 🔑 e\u{301} \n"),
        ("--yes", "--yes\n"),
    ])
    func valueIsSentByteForByte(_ value: String, _ payload: String) async throws {
        let sent = await requests(answering: Self.written) {
            _ = try await $0.setSecret(Self.root, to: SecretValue(value), scope: nil, type: nil, replacing: true)
        }
        let request = try #require(sent.first)
        #expect(request.standardInput.map(Array.init) == Array(payload.utf8))
        #expect(!request.arguments.contains { $0.contains(value) })
        #expect(!request.environment.values.contains { $0.contains(value) })
        // What the CLI does with it: `input.replace(/\r?\n$/, "")`.
        var received = Array(payload.utf8)
        received.removeLast()
        if received.last == 0x0D { received.removeLast() }
        #expect(received == Array(value.utf8))
    }

    @Test func theLongestValueFitsTheCLIsLimit() throws {
        let payload = try SecretValue(String(repeating: "\u{FFFD}", count: 10_000)).stdinPayload()
        #expect(payload.count == 30_001)
        #expect(payload.count <= 40_002)
    }

    @Test func submittedValueIsRedactedInFailures() async {
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: ProjectFixtures.error("failed", "Can't store synthetic-value-1 here."))
        }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Can't store [redacted] here.")) {
            _ = try await client(runner).setSecret(Self.root, to: SecretValue("synthetic-value-1"), scope: nil, type: nil, replacing: true)
        }
    }

    // MARK: Answers

    @Test func readsAndChangesReturnWhatTheCLIPrinted() async throws {
        func answer(_ json: String) -> RelicCLIClient {
            client(MockRunner { _ in CommandResult(status: 0, stdout: Data("\n\n\(json)".utf8)) })
        }
        func answer(_ data: Data) -> RelicCLIClient { answer(String(decoding: data, as: UTF8.self)) }

        #expect(try await answer(ProjectFixtures.projectsJSON).listProjects().projects.count == 2)
        #expect(try await answer(ProjectFixtures.detailedProjectJSON).loadProject("prj_1").canManage == true)
        #expect(try await answer(ProjectFixtures.rotationJSON).rotationReport(forProject: "prj_1").environments.count == 2)
        #expect(try await answer(ProjectFixtures.valueJSON).secretValue(Self.root).valueType == .string)
        #expect(try await answer(ProjectFixtures.historyJSON).history(of: Self.root).versions.count == 2)
        #expect(try await answer(ProjectFixtures.revealedHistoryJSON).value(ofVersion: 1, of: Self.root)
            == SecretValue("synthetic-old"))

        #expect(try await answer(Self.written).setSecret(Self.root, to: SecretValue("v"), scope: nil, type: nil, replacing: true) == .created)
        #expect(try await answer(Self.written.replacingOccurrences(of: "created", with: "updated"))
            .setSecret(Self.root, to: SecretValue("v"), scope: nil, type: nil, replacing: true) == .updated)
        try await answer(#"{"status":"deleted","projectId":"prj_1","environment":"production","folder":"Web app","key":"API_KEY"}"#)
            .deleteSecret(Self.inFolder)
        let restored = #"{"status":"restored","projectId":"prj_1","environment":"production","folder":null,"key":"API_KEY","version":3,"wasDeleted":true}"#
        #expect(try await answer(restored).restoreSecret(Self.root, toVersion: 3)
            == SecretRestoreResult(changed: true, wasDeleted: true))
        let unchanged = restored.replacingOccurrences(of: "restored", with: "unchanged").replacingOccurrences(of: "true", with: "false")
        #expect(try await answer(unchanged).restoreSecret(Self.root, toVersion: 3)
            == SecretRestoreResult(changed: false, wasDeleted: false))
        try await answer(#"{"projectId":"prj_1","environment":"production","folder":null,"key":"API_KEY","rotateEveryDays":30}"#)
            .setRotationPolicy(.secret(Self.root), everyDays: 30)
        try await answer(#"{"projectId":"prj_1","environment":"production","folder":null,"key":null,"rotateEveryDays":null}"#)
            .setRotationPolicy(.environment(Self.production), everyDays: nil)

        #expect(try await answer(#"{"id":"env_9","name":"x","projectId":"prj_1"}"#)
            .createEnvironment(named: "x", inProject: "prj_1") == "env_9")
        try await answer(#"{"id":"env_1","name":"x","projectId":"prj_1"}"#).renameEnvironment("env_1", inProject: "prj_1", to: "x")
        try await answer(#"{"id":"env_1","name":"x","projectId":"prj_1","deleted":true}"#).deleteEnvironment("env_1", inProject: "prj_1")
        let folder = #"{"id":"fld_9","name":"x","environmentId":"env_1","projectId":"prj_1"}"#
        #expect(try await answer(folder).createFolder(named: "x", inEnvironment: "env_1", project: "prj_1") == "fld_9")
        try await answer(folder).renameFolder("fld_9", inEnvironment: "env_1", project: "prj_1", to: "x")
        try await answer(folder.replacingOccurrences(of: "}", with: #","deleted":true}"#))
            .deleteFolder("fld_9", inEnvironment: "env_1", project: "prj_1")

        #expect(try await answer(#"{"id":"prj_9","name":"x"}"#).createProject(named: "x", in: nil, priceConfirmed: false) == "prj_9")
        try await answer(#"{"id":"prj_1","name":"x"}"#).renameProject("prj_1", to: "x")
        try await answer(#"{"id":"prj_1","name":"x","isArchived":true}"#).archiveProject("prj_1")
        try await answer(#"{"id":"prj_1","name":"x","isArchived":false}"#).unarchiveProject("prj_1", priceConfirmed: false)
        try await answer(#"{"id":"prj_1","name":"x","organizationId":"org_1","organizationAccess":"none"}"#)
            .moveProject("prj_1", to: OrganizationPlacement(organizationID: "org_1"))
        try await answer(#"{"id":"prj_1","name":"x","organizationAccess":"editor"}"#).setOrganizationAccess(.editor, ofProject: "prj_1")
    }

    @Test func aNewScopeIsConfirmed() async throws {
        func answer(_ data: Data) -> RelicCLIClient { client(MockRunner { _ in CommandResult(status: 0, stdout: data) }) }
        let updated = ProjectFixtures.scopeJSON
        #expect(try await answer(updated).setScope(.server, of: Self.root))
        let unchanged = ProjectFixtures.replacing("updated", with: "unchanged", in: updated)
        #expect(try await answer(unchanged).setScope(.server, of: Self.root) == false)
        let inFolder = ProjectFixtures.replacing(#""folder": null"#, with: #""folder": "Web app""#, in: updated)
        #expect(try await answer(inFolder).setScope(.server, of: Self.inFolder))

        // The app doesn't refuse a key that `secrets set` wouldn't take: the secret is there already.
        let odd = ProjectFixtures.replacing("API_KEY", with: "my-key", in: updated)
        #expect(try await answer(odd).setScope(.server, of: SecretAddress(projectID: "prj_1", environment: "production", key: "my-key")))
    }

    @Test(arguments: [
        ("\"updated\"", "\"created\""), ("\"updated\"", "null"), ("prj_1", "prj_2"), ("production", "dev"),
        ("\"folder\": null", "\"folder\": \"Web app\""), ("API_KEY", "OTHER"), ("\"server\"", "\"client\""), ("\"server\"", "null"),
        ("\"server\"", "1"), ("{", ""),
    ])
    func anotherScopeAnswerIsUnclear(_ old: String, _ new: String) async {
        let runner = MockRunner { _ in
            CommandResult(status: 0, stdout: ProjectFixtures.replacing(old, with: new, in: ProjectFixtures.scopeJSON))
        }
        await #expect(throws: VaultError.outcomeUnknown) { _ = try await client(runner).setScope(.server, of: Self.root) }
        #expect(runner.requests.count == 1)
    }

    /// The environment's policy in answer to a secret's change is the mistake the contract warns about.
    @Test(arguments: [
        "", "✔ done", "{}", "[]",
        #"{"projectId":"prj_1","environment":"production","folder":null,"key":null,"rotateEveryDays":30}"#,
        #"{"projectId":"prj_1","environment":"production","folder":null,"key":"API_KEY","rotateEveryDays":90}"#,
        #"{"projectId":"prj_1","environment":"production","folder":"Web app","key":"API_KEY","rotateEveryDays":30}"#,
    ])
    func anUnclearAnswerToAChangeIsNotAFailure(_ json: String) async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(json.utf8)) }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await client(runner).setRotationPolicy(.secret(Self.root), everyDays: 30)
        }
    }

    @Test func aChangeThatDidNotFinishMayHaveHappened() async {
        for error in [CommandRunnerError.timedOut, .outputLimitExceeded] {
            let runner = MockRunner { _ in throw error }
            await #expect(throws: VaultError.outcomeUnknown) {
                _ = try await client(runner).createProject(named: "Shop", in: nil, priceConfirmed: true)
            }
            #expect(runner.requests.count == 1)
        }
        let backend = MockRunner { _ in
            CommandResult(status: 1, stdout: ProjectFixtures.error("failed", "Couldn't reach Relic (request timed out after 30s)."))
        }
        await #expect(throws: VaultError.outcomeUnknown) { try await client(backend).archiveProject("prj_1") }

        let killed = MockRunner { _ in CommandResult(status: 9) }
        await #expect(throws: VaultError.outcomeUnknown) { try await client(killed).archiveProject("prj_1") }

        let reading = MockRunner { _ in throw CommandRunnerError.timedOut }
        await #expect(throws: VaultError.timedOut) { _ = try await client(reading).listProjects() }
        let notStarted = MockRunner { _ in throw CommandRunnerError.launchFailed }
        await #expect(throws: VaultError.launchFailed) { try await client(notStarted).archiveProject("prj_1") }
    }

    @Test func unreadableListsAreReported() async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data("Your Projects".utf8)) }
        await #expect(throws: VaultError.invalidOutput) { _ = try await client(runner).listProjects() }
        await #expect(throws: VaultError.invalidOutput) { _ = try await client(runner).secretValue(Self.root) }
        let other = MockRunner { _ in CommandResult(status: 0, stdout: ProjectFixtures.detailedProjectJSON) }
        await #expect(throws: VaultError.invalidOutput) { _ = try await client(other).loadProject("prj_2") }
    }

    // MARK: Older CLIs

    @Test func detailsFallBackOnceForAnOlderCLI() async throws {
        let runner = MockRunner { request in
            request.arguments.contains("--details")
                ? CommandResult(status: 1, stdout: Data("\n".utf8), stderr: Data("Error: unknown option '--details'".utf8))
                : CommandResult(status: 0, stdout: ProjectFixtures.secretsJSON)
        }
        let support = CLIOptionSupport()
        #expect(try await client(runner, support: support).listSecrets(in: Self.production).secrets.count == 2)
        // The app makes a new client for every call.
        #expect(try await client(runner, support: support).listSecrets(in: Self.production).secrets.count == 2)
        let plain = ["secrets", "--json", "--project=prj_1", "--environment=production"]
        #expect(runner.requests.map(\.arguments) == [
            ["secrets", "--json", "--details", "--project=prj_1", "--environment=production"], plain, plain,
        ])

        // An updated executable has another hash and is asked again.
        let updated = ValidatedExecutable(configuredPath: "/opt/example/bin/relic", resolvedPath: "/opt/example/libexec/relic",
                                          sha256: String(repeating: "cd", count: 32), size: 1)
        #expect(support.mayAccept("--details", updated))
        #expect(!support.mayAccept("--details", Fixtures.executable))
    }

    @Test func otherFailuresAreNotRetriedWithoutDetails() async {
        let support = CLIOptionSupport()
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: ProjectFixtures.error("failed", "Error: Uncaught ConvexError"))
        }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Uncaught ConvexError")) {
            _ = try await client(runner, support: support).listSecrets(in: Self.production)
        }
        #expect(runner.requests.count == 1)
        #expect(support.mayAccept("--details", Fixtures.executable))
    }

    @Test func newCommandsOnAnOlderCLIAskForAnUpdate() async {
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: Data("\n".utf8), stderr: Data("\nError: unknown option '--json'\n".utf8))
        }
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await client(runner).restoreSecret(Self.root, toVersion: 1) }
        await #expect(throws: VaultError.unsupportedCLI) {
            try await client(runner).setRotationPolicy(.secret(Self.root), everyDays: nil)
        }
        #expect(!VaultError.unsupportedCLI.message.contains("vault"))
    }

    /// Refuses the first option that it doesn't know, like the real one.
    private static let olderCLI: @Sendable (CommandRequest) throws -> CommandResult = { request in
        let options = request.arguments.prefix { $0 != "--" }
        guard let option = options.first(where: { $0.hasPrefix("--version") || ["--create-only", "--audit"].contains($0) }) else {
            let output = switch request.arguments.prefix(2) {
            case ["secrets", "get"]: ProjectFixtures.valueJSON
            case ["secrets", "set"]: Data(written.replacingOccurrences(of: "created", with: "updated").utf8)
            default: ProjectFixtures.revealedHistoryJSON
            }
            return CommandResult(status: 0, stdout: output)
        }
        return CommandResult(status: 1, stdout: Data("\n".utf8), stderr: Data("\n  Error: unknown option '\(option)'\n".utf8))
    }

    /// The optional options of every request that was sent.
    private static func optional(_ runner: MockRunner) -> [[String]] {
        runner.requests.map { $0.arguments.filter { $0.hasPrefix("--version") || $0 == "--audit" } }
    }

    @Test func oneVersionComesOutOfAllOnAnOlderCLI() async throws {
        let runner = MockRunner(Self.olderCLI)
        let support = CLIOptionSupport()
        #expect(try await client(runner, support: support).value(ofVersion: 1, of: Self.root) == SecretValue("synthetic-old"))
        #expect(try await client(runner, support: support).value(ofVersion: 2, of: Self.root) == SecretValue("synthetic-new"))
        #expect(Self.optional(runner) == [["--version=1", "--audit"], ["--audit"], [], []])
        #expect(runner.requests.allSatisfy { $0.arguments.starts(with: ["history", "--json", "--reveal", "--yes"]) })
        await #expect(throws: VaultError.notFound(.version, detail: "Version 7 is no longer in the history. Reload to see what changed.")) {
            _ = try await client(runner, support: support).value(ofVersion: 7, of: Self.root)
        }
    }

    @Test func onlyTheRefusedOptionIsDropped() async throws {
        for (refused, left) in [("--audit", "--version=1"), ("--version", "--audit")] {
            let runner = MockRunner { request in
                guard request.arguments.contains(where: { $0.hasPrefix(refused) }) else {
                    return CommandResult(status: 0, stdout: ProjectFixtures.revealedHistoryJSON)
                }
                // The other option as a suggestion must not be taken for the refused one.
                let other = refused == "--audit" ? "--version" : "--audit"
                return CommandResult(status: 1, stdout: Data("\n".utf8),
                                     stderr: Data("\n  Error: unknown option '\(refused)'\n(Did you mean \(other)?)\n".utf8))
            }
            let support = CLIOptionSupport()
            _ = try await client(runner, support: support).value(ofVersion: 1, of: Self.root)
            #expect(Self.optional(runner) == [["--version=1", "--audit"], [left]])
            #expect(support.mayAccept("--audit", Fixtures.executable) == (refused != "--audit"))
        }
    }

    @Test func aReadIsNotAuditedOnAnOlderCLI() async throws {
        let runner = MockRunner(Self.olderCLI)
        let support = CLIOptionSupport()
        for _ in 0..<2 { _ = try await client(runner, support: support).secretValue(Self.root) }
        #expect(Self.optional(runner) == [["--audit"], [], []])
        // The refusal counts for the versions too.
        _ = try await client(runner, support: support).value(ofVersion: 1, of: Self.root)
        #expect(Self.optional(runner).suffix(2) == [["--version=1"], []])
    }

    @Test func theNewerCLIsRefusalIsUnderstood() async throws {
        let message = "Unknown option --audit. Run `relic secrets get --help` for usage."
        let runner = MockRunner { request in
            request.arguments.contains("--audit")
                ? CommandResult(status: 1, stdout: ProjectFixtures.error("invalid_option", message), stderr: Data("× \(message)".utf8))
                : CommandResult(status: 0, stdout: ProjectFixtures.valueJSON)
        }
        _ = try await client(runner).secretValue(Self.root)
        #expect(runner.requests.count == 2)
    }

    /// Anything but a refused option is shown, and the value isn't read without the audit.
    @Test(arguments: [
        (ProjectFixtures.error("failed", "Couldn't record this read."), ""),
        (ProjectFixtures.error("invalid_option", "--audit needs --reveal"), "× --audit needs --reveal"),
        (ProjectFixtures.error("rate_limited", "Too many requests.", extra: #","retryAfterSeconds":3"#), ""),
        (ProjectFixtures.error("grant_required", "Environment unknown option --audit is protected."), ""),
        (ProjectFixtures.error("failed", "unknown option --audit"), "unknown option --audit"),
        (Data(), "Environment unknown option --audit is protected."),
        (Data(), #"Environment "unknown option --audit" not found."#),
        (Data(), "unknown option '--audits'"),
        (Data(), ""),
        // A command that printed a value is never run again, whatever it says.
        (ProjectFixtures.valueJSON, "Error: unknown option '--audit'"),
        (ProjectFixtures.revealedHistoryJSON, "Error: unknown option '--audit'"),
    ])
    func otherFailuresOfAnAuditedReadAreFinal(_ stdout: Data, _ stderr: String) async {
        let runner = MockRunner { _ in CommandResult(status: 1, stdout: stdout, stderr: Data(stderr.utf8)) }
        let support = CLIOptionSupport()
        await #expect(throws: VaultError.self) { _ = try await client(runner, support: support).secretValue(Self.root) }
        #expect(runner.requests.count == 1)
        await #expect(throws: VaultError.self) { _ = try await client(runner, support: support).value(ofVersion: 1, of: Self.root) }
        #expect(runner.requests.count == 2)
        #expect(support.mayAccept("--audit", Fixtures.executable))
    }

    @Test func aReadThatDoesNotFinishIsNotRepeated() async {
        for error in [CommandRunnerError.timedOut, .outputLimitExceeded] {
            let runner = MockRunner { _ in throw error }
            await #expect(throws: VaultError.self) { _ = try await client(runner).secretValue(Self.root) }
            await #expect(throws: VaultError.self) { _ = try await client(runner).value(ofVersion: 1, of: Self.root) }
            #expect(runner.requests.count == 2)
        }
    }

    @Test func anOlderCLICannotChangeAScope() async {
        // What 0.16.1 prints. It starts nothing.
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: Data("\n".utf8),
                          stderr: Data("  Unexpected argument: scope, API_KEY, server\n\n  Run relic --help for more information.\n\n".utf8))
        }
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await client(runner).setScope(.server, of: Self.root) }
        #expect(runner.requests.count == 1)
    }

    @Test func createOnlyFallsBackOnAnOlderCLI() async throws {
        let runner = MockRunner(Self.olderCLI)
        let support = CLIOptionSupport()
        for _ in 0..<2 {
            #expect(try await client(runner, support: support)
                .setSecret(Self.root, to: SecretValue("v"), scope: nil, type: nil, replacing: false) == .updated)
        }
        #expect(runner.requests.map { $0.arguments.contains("--create-only") } == [true, false, false])
        #expect(runner.requests.allSatisfy { $0.standardInput == Data("v\n".utf8) })
        #expect(support.mayAccept("--version", Fixtures.executable))
    }

    @Test func aSecretThatExistsIsNotReplaced() async {
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: ProjectFixtures.error("secret_exists", #"Secret "API_KEY" already exists in production."#))
        }
        await #expect(throws: VaultError.replacementNotConfirmed("API_KEY already exists here. Its old value stays in the history.")) {
            _ = try await client(runner).setSecret(Self.root, to: SecretValue("v"), scope: nil, type: nil, replacing: false)
        }
        // The person already agreed, so this isn't a question.
        await #expect(throws: VaultError.commandFailed(status: 1, detail: #"Secret "API_KEY" already exists in production."#)) {
            _ = try await client(runner).setSecret(Self.root, to: SecretValue("v"), scope: nil, type: nil, replacing: true)
        }
        #expect(runner.requests.count == 2)
    }

    /// CLI 0.16.1 on stderr, and the newer one with the envelope on stdout and the text on stderr.
    @Test(arguments: [
        ("", "Error: unknown option '--json'"),
        ("", "Unknown command: unarchive\nAvailable commands:\n  login  Authenticate with Relic"),
        ("", "Unexpected argument: whoami"),
        ("Unknown option --json. Run `relic whoami --help` for usage.", "× Unknown option --json. Run `relic whoami --help` for usage."),
        (#"Unknown command "unarchive". Run `relic project --help` to see the commands."#, "× Unknown command"),
        (#"Unexpected argument "x". Run `relic project --help` for usage."#, "× Unexpected argument"),
        // After CLI 0.17 what was typed is not repeated, and under `relic password` not even an option's name.
        ("Unknown option --review. Run `relic access protect --help` for usage.", "× Unknown option --review."),
        ("Unknown option. A password is never taken as an argument: use the prompt or stdin. Run `relic password set --help` for usage.", "× Unknown option."),
        ("Unknown command. Did you mean `relic secrets`?", "× Unknown command."),
        ("Unknown command. Run `relic --help` to see the commands.", "× Unknown command."),
        ("2 unexpected arguments. Run `relic vault show --help` for usage.", "× 2 unexpected arguments."),
        ("1 unexpected argument. Run `relic whoami --help` for usage.", "× 1 unexpected argument."),
        ("Unexpected arguments. Run `relic vault show --help` for usage.", "× Unexpected arguments."),
        ("Unexpected argument. A password is never taken as an argument: use the prompt or stdin. Run `relic password unlock --help` for usage.", "× Unexpected argument."),
    ])
    func usageErrorsAskForAnUpdate(_ message: String, _ stderr: String) {
        let stdout = message.isEmpty ? Data("\n".utf8) : ProjectFixtures.error("invalid_option", message)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(stderr.utf8), stdout: stdout) == .unsupportedCLI)
    }

    @Test func otherInvalidOptionsAreNotUsageErrors() {
        for text in [#"Project "unknown option" can't be moved."#, "The name has an unknown option in it.",
                     "Field `passphrase` must be a single line.", "UNLOCK is locked.",
                     "The note has 2 unexpected arguments in it.", "Version 2 unexpected argument"] {
            #expect(classify("invalid_option", text) == .commandFailed(status: 1, detail: text))
        }
    }

    @Test func aSecretsNameDoesNotEndTheSession() {
        let text = "UNLOCK_CODE has no previous versions to roll back to"
        #expect(classify("failed", text) == .commandFailed(status: 1, detail: text))
    }

    @Test func notesOnStderrAreNotPartOfAnEnvelopesFailure() {
        #expect(RelicCLIClient.classifyFailure(
            status: 1, stderr: Data("Welcome to Relic. Start with relic login.\n".utf8),
            stdout: ProjectFixtures.error("failed", "Something else.")) == .commandFailed(status: 1, detail: "Something else."))
    }

    @Test func readsTheAccountAndTheOrganizations() async throws {
        func answer(_ json: String) -> RelicCLIClient {
            client(MockRunner { _ in CommandResult(status: 0, stdout: Data(json.utf8)) })
        }
        let account = #"{"id":"user_1","name":"Ada","email":"ada@example.com","plan":"Pro trial","hasPro":true,"canWrite":true,"hasKeys":true,"hasStoredPassword":false}"#
        #expect(try await answer(account).account()
            == Account(id: "user_1", email: "ada@example.com", name: "Ada", plan: "Pro trial", canWrite: true, hasKeys: true, hasStoredPassword: false))
        let odd = account.replacingOccurrences(of: #""Ada""#, with: #"" ""#).replacingOccurrences(of: "ada@", with: #"a\u202eda@"#)
        #expect(try await answer(odd).account()
            == Account(id: "user_1", email: "a da@example.com", name: nil, plan: "Pro trial", canWrite: true, hasKeys: true, hasStoredPassword: false))
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answer(account.replacingOccurrences(of: "ada@example.com", with: "")).account()
        }

        let organizations = #"{"organizations":[{"id":"org_1","name":"Acme","slug":"acme","role":"owner"},{"id":"a b","name":"Odd","slug":"o","role":"member"},{"id":"org_2","name":"B\nC","slug":"b","role":null}]}"#
        #expect(try await answer(organizations).listOrganizations()
            == [Organization(id: "org_1", name: "Acme", role: "owner"), Organization(id: "org_2", name: "B C")])
        #expect(try await answer(#"{"organizations":[]}"#).listOrganizations().isEmpty)
        await #expect(throws: VaultError.invalidOutput) { _ = try await answer(#"{"organizations":[{"id":"a b","name":"x"}]}"#).listOrganizations() }
        await #expect(throws: VaultError.invalidOutput) { _ = try await answer("[]").listOrganizations() }
    }

    // MARK: Failures

    private func classify(_ code: String, _ message: String) -> VaultError {
        RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: ProjectFixtures.error(code, message))
    }

    @Test func tellsApartWhyTheCLICannotDecrypt() {
        let noPassword = "No password set. Run `relic` to open the TUI and set up your password first."
        let wrong = "Failed to decrypt project key. Your stored password may be incorrect."
        let noKeys = "No encryption keys found. Run `relic` to open the TUI and set up your keys first."
        let offline = "Couldn't reach Relic (network error)."
        #expect(classify("failed", noPassword) == .cliLocked(detail: noPassword))
        #expect(classify("failed", wrong) == .passwordIncorrect(detail: wrong))
        #expect(classify("failed", noKeys) == .noKeys(detail: noKeys))
        #expect(classify("failed", offline) == .network(detail: offline))
        #expect(classify("password_required", "Any text.") == .cliLocked(detail: "Any text."))
        #expect(classify("password_incorrect", "Any text.") == .passwordIncorrect(detail: "Any text."))
        #expect(classify("no_keys", "Any text.") == .noKeys(detail: "Any text."))
        #expect(classify("network", "Any text.") == .network(detail: "Any text."))
        #expect(classify("not_logged_in", "Not logged in. Run `relic login` first.")
            == .signedOut(detail: "Not logged in. Run `relic login` first."))
    }

    @Test func paymentConfirmationKeepsOnlyThePrice() {
        #expect(classify("invalid_option", "Adding a project costs $2/month. Re-run with --yes to confirm.")
            == .paymentConfirmationNeeded(price: "Adding a project costs $2/month."))
        #expect(classify("invalid_option", "Adding a share costs $1/month. Confirm to proceed. Re-run with --yes to confirm.")
            == .paymentConfirmationNeeded(price: "Adding a share costs $1/month. Confirm to proceed."))
        // The newer CLI says it in fields.
        func payment(_ extra: String, _ message: String = "Costs money.") -> VaultError {
            RelicCLIClient.classifyFailure(status: 1, stderr: Data(),
                                           stdout: ProjectFixtures.error("invalid_option", message, extra: extra), redacting: ["hidden"])
        }
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: ProjectFixtures.paymentJSON)
            == .paymentConfirmationNeeded(price: "Adding a project costs $2/month."))
        #expect(payment(#","confirmation":"payment","confirmationMessage":"\u001b[1mCosts\u001b[0m $2 for\u202e hidden.""#)
            == .paymentConfirmationNeeded(price: "Costs $2 for  [redacted]."))
        for extra in [#","confirmation":"payment""#, #","confirmation":"delete","confirmationMessage":"Costs $2.""#,
                      #","confirmation":"payment","confirmationMessage":" ""#, #","confirmation":"payment","confirmationMessage":2"#,
                      #","confirmation":true,"confirmationMessage":"Costs $2.""#, #","confirmationMessage":"Costs $2.""#] {
            #expect(payment(extra) == .commandFailed(status: 1, detail: "Costs money."), "\(extra)")
            #expect(payment(extra, "Costs $3. Re-run with --yes to confirm.") == .paymentConfirmationNeeded(price: "Costs $3."), "\(extra)")
        }
        #expect(RelicCLIClient.classifyFailure(
            status: 1, stderr: Data(),
            stdout: ProjectFixtures.error("failed", "Failed.", extra: #","confirmation":"payment","confirmationMessage":"Costs $2.""#))
            == .commandFailed(status: 1, detail: "Failed."))
        let other = "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt)."
        #expect(classify("invalid_option", other) == .commandFailed(status: 1, detail: other))
        let limit = "Relic Pro is required to create projects. It costs $12/month or $120/year."
        #expect(classify("failed", limit) == .commandFailed(status: 1, detail: limit))
    }

    @Test(arguments: [
        (#","retryAfterSeconds":12"#, 12), (#","retryAfterSeconds":0"#, 0), (#","retryAfterSeconds":1.2"#, 2),
        (#","retryAfterSeconds":86400"#, 86_400), ("", 0), (#","retryAfterSeconds":-5"#, 0), (#","retryAfterSeconds":86401"#, 0),
        (#","retryAfterSeconds":1e300"#, 0), (#","retryAfterSeconds":1e999"#, 0), (#","retryAfterSeconds":"12""#, 0),
        (#","retryAfterSeconds":null"#, 0), (#","retryAfterSeconds":12,"later":{"x":[1]}"#, 12),
    ])
    func tooManyRequestsHaveAWaitingTime(_ extra: String, _ seconds: Int) {
        // The text says something else, and the code counts.
        let document = ProjectFixtures.error("rate_limited", "Not logged in. This project is archived.", extra: extra)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: document) == .rateLimited(retryAfterSeconds: seconds))
    }

    @Test(arguments: [
        (#""https://withrelic.com/dashboard?action=upgrade""#, "https://withrelic.com/dashboard?action=upgrade"),
        (#""http://withrelic.com/dashboard""#, nil), (#""https://withrelic.com.example/x""#, nil),
        (#""https://www.withrelic.com/x""#, nil), (#""https://a@withrelic.com/x""#, nil), (#""https://a:b@withrelic.com/x""#, nil),
        (#""https://withrelic.com:8443/x""#, nil), (#""https://withrelic.com@example.com/x""#, nil), (#""javascript:alert(1)""#, nil),
        (#""""#, nil), ("7", nil), ("null", nil),
    ] as [(String, String?)])
    func onlyRelicsOwnPageIsTheUpgradeLink(_ json: String, _ link: String?) {
        let text = "Your account has no active plan, so it is read-only."
        let document = ProjectFixtures.error("plan_required", text, extra: #","upgradeUrl":\#(json)"#)
        let error = RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: document)
        #expect(error == .planRequired(detail: text, upgradeURL: link.flatMap(URL.init)))
        #expect(error.dashboardLink == link.flatMap(URL.init))
    }

    @Test func refusalsHaveTheirOwnCodes() {
        // Texts that would mean something else without the code.
        for text in ["Unauthorized", "Vault locked", "Project not found"] {
            #expect(classify("permission_denied", text) == .readOnly(detail: text))
            #expect(classify("project_inaccessible", text) == .readOnly(detail: text))
            #expect(classify("grant_required", text) == .protectedEnvironment(detail: text))
            #expect(classify("plan_required", text) == .planRequired(detail: text, upgradeURL: nil))
        }
        #expect(classify("grant_required", " ") == .protectedEnvironment(detail: nil))
    }

    @Test func aRefusedChangeIsNotUnclear() async {
        for (document, error) in [
            (ProjectFixtures.error("rate_limited", "Request timed out.", extra: #","retryAfterSeconds":2"#), VaultError.rateLimited(retryAfterSeconds: 2)),
            (ProjectFixtures.error("plan_required", ""), .planRequired(detail: nil, upgradeURL: nil)),
        ] {
            let runner = MockRunner { _ in CommandResult(status: 1, stdout: document) }
            await #expect(throws: error) { _ = try await client(runner).setScope(.server, of: Self.root) }
            #expect(runner.requests.count == 1)
        }
    }

    @Test func tellsWhatIsGone() {
        #expect(classify("project_not_found", #"Project "x" not found"#) == .notFound(.project, detail: #"Project "x" not found"#))
        #expect(classify("environment_not_found", #"Environment "x" not found. Available: dev"#)
            == .notFound(.environment, detail: #"Environment "x" not found. Available: dev"#))
        #expect(classify("folder_not_found", "Folder not found") == .notFound(.folder, detail: "Folder not found"))
        #expect(classify("secret_not_found", #"Secret "K" not found in production."#)
            == .notFound(.secret, detail: #"Secret "K" not found in production."#))
        // `secrets set|get|delete` report a missing project as `failed`.
        #expect(classify("failed", "Project not found") == .notFound(.project, detail: "Project not found"))
        #expect(classify("failed", "Version 9 not found. Available versions: v1")
            == .notFound(.version, detail: "Version 9 not found. Available versions: v1"))
        #expect(classify("invalid_option", "Version 99 not found. Available versions: v1, v2")
            == .notFound(.version, detail: "Version 99 not found. Available versions: v1, v2"))
        #expect(classify("item_not_found", "Vault item not found.") == .notFound(.item, detail: "Vault item not found."))
        // After CLI 0.17 a link, an expiry and a removal say it with a code too.
        #expect(classify("item_changed", "Item changed elsewhere. Reload your vault and try again.") == .itemChanged)
    }

    @Test func recognizesProtectedEnvironments() {
        let noGrant = "Environment production is protected. Request time-limited access from another project member with `relic access request -e production --all`, or create a break-glass override with `relic access override -e production --all --reason \"...\"`."
        guard case .protectedEnvironment(let detail) = classify("failed", noGrant) else {
            Issue.record("not recognized")
            return
        }
        #expect(detail?.hasPrefix("Environment production is protected.") == true)
        #expect(classify("failed", "encryptedData must be a non-empty string")
            == .protectedEnvironment(detail: "This Relic CLI can't read values of a protected environment. Update it and trust it again."))
        for text in ["This grant has expired.", "That access grant was not found for your account.",
                     "Only the project owner can delete a protected environment"] {
            #expect(classify("failed", text) == .protectedEnvironment(detail: text))
        }
    }

    @Test(arguments: [
        ("failed", "This project is archived"),
        ("failed", #"Project "Shop" is archived."#),
        ("failed", "This project is shared with you as read-only. Ask the owner to make changes."),
        ("failed", "You have read-only access to this project. Ask an organization admin for the editor role."),
        ("failed", "Your account has no active plan, so it is read-only. You can still read and export your secrets. Choose a plan at https://withrelic.com/dashboard?action=upgrade to make changes."),
        ("failed", "The project owner has no active plan, so this project is read-only."),
        ("failed", "This organization's plan doesn't include projects. Existing projects are read-only."),
        ("invalid_option", #"Project "x" is shared with you. Only the project owner or an organization admin can change it."#),
    ])
    func recognizesReadOnlyProjects(_ code: String, _ message: String) {
        #expect(classify(code, message) == .readOnly(detail: message))
    }

    @Test func quotedNamesDecideNothing() {
        let message = #"Cannot create new secret "locked unknown option not logged in". Environment already has 1024 secrets."#
        #expect(classify("failed", message) == .commandFailed(status: 1, detail: message))
        #expect(classify("failed", #"Project "Locked" is archived."#) == .readOnly(detail: #"Project "Locked" is archived."#))
        #expect(classify("environment_not_found", #"Environment "session expired" not found."#)
            == .notFound(.environment, detail: #"Environment "session expired" not found."#))
    }

    @Test func commandsThatDontPrintTheEnvelope() async {
        // `rotation status --json` fails with nothing on either stream.
        let silent = MockRunner { _ in CommandResult(status: 2) }
        await #expect(throws: VaultError.commandFailed(status: 2, detail: nil)) {
            _ = try await client(silent).rotationReport(forProject: "prj_1")
        }
        let envelope = MockRunner { _ in
            CommandResult(status: 2, stdout: ProjectFixtures.error("network", "Couldn't reach Relic (network error)."))
        }
        await #expect(throws: VaultError.network(detail: "Couldn't reach Relic (network error).")) {
            _ = try await client(envelope).rotationReport(forProject: "prj_1")
        }
        // `history --json` fails as text on stderr.
        for (text, expected) in [
            ("Not logged in. Run `relic login` first.", VaultError.signedOut(detail: "Not logged in. Run `relic login` first.")),
            ("Secret not found", .notFound(.secret, detail: "Secret not found")),
            ("No encryption keys found. Run 'relic' to set up your keys first.",
             .noKeys(detail: "No encryption keys found. Run 'relic' to set up your keys first.")),
            ("Failed to decrypt project key. Your stored password may be incorrect.",
             .passwordIncorrect(detail: "Failed to decrypt project key. Your stored password may be incorrect.")),
            ("Something else.", .commandFailed(status: 1, detail: "Something else.")),
        ] {
            let runner = MockRunner { _ in CommandResult(status: 1, stderr: Data("\u{1B}[31m\(text)\u{1B}[39m\n".utf8)) }
            await #expect(throws: expected) { _ = try await client(runner).value(ofVersion: 1, of: Self.root) }
        }
    }
}
