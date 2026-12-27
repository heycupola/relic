import Foundation
import Testing
@testable import RelicDesktopCore

private let root = EnvironmentPlace(projectID: "prj_1", environmentID: "env_1")
private let inFolder = EnvironmentPlace(projectID: "prj_1", environmentID: "env_1", folderID: "fld_1")

/// A client whose CLI ends with these two texts.
private func ending(_ status: Int32, stdout: String = "", stderr: String = "") -> (RelicCLIClient, MockRunner) {
    let runner = MockRunner { _ in CommandResult(status: status, stdout: Data(stdout.utf8), stderr: Data(stderr.utf8)) }
    return (RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                           support: CLIOptionSupport(), sessionSupport: SessionSupport()), runner)
}

private func refusing(_ code: String, _ message: String) -> RelicCLIClient {
    ending(1, stdout: String(decoding: ProjectFixtures.error(code, message), as: UTF8.self)).0
}

private func document(_ status: String = "planned", project: String = "prj_1", folder: String = "null", created: [String] = [],
                      updated: [String] = [], unchanged: [String] = [], skipped: [String] = [], conflicts: [String] = [],
                      invalid: String = "[]") -> String {
    func list(_ names: [String]) -> String { String(decoding: try! JSONEncoder().encode(names), as: UTF8.self) }
    return """
    {"status":"\(status)","projectId":"\(project)","environment":"production","folder":\(folder),"created":\(list(created)),
     "updated":\(list(updated)),"unchanged":\(list(unchanged)),"skipped":\(list(skipped)),"conflicts":\(list(conflicts)),
     "invalid":\(invalid),"warnings":[]}
    """
}

@Suite("Import and export commands")
struct ImportExportClientTests {
    typealias Call = @Sendable (RelicCLIClient) async throws -> Void

    static let argumentCases: [(call: Call, arguments: [String], timeout: TimeInterval, limit: Int)] = [
        ({ _ = try await $0.importPlan(of: "/tmp/a b/.env", into: root) },
         ["import", "--json", "--dry-run", "--project=prj_1", "--environment=env_1", "--", "/tmp/a b/.env"], 165, 4 << 20),
        ({ _ = try await $0.importPlan(of: "/--yes", into: inFolder) },
         ["import", "--json", "--dry-run", "--project=prj_1", "--environment=env_1", "--folder=fld_1", "--", "/--yes"], 165, 4 << 20),
        ({ _ = try await $0.importSecrets(from: "/a.env", into: root, existing: nil) },
         ["import", "--json", "--yes", "--project=prj_1", "--environment=env_1", "--", "/a.env"], 495, 4 << 20),
        ({ _ = try await $0.importSecrets(from: "/a.env", into: root, existing: .keep) },
         ["import", "--json", "--yes", "--skip-existing", "--project=prj_1", "--environment=env_1", "--", "/a.env"], 495, 4 << 20),
        ({ _ = try await $0.importSecrets(from: "/a.env", into: inFolder, existing: .replace) },
         ["import", "--json", "--yes", "--overwrite", "--project=prj_1", "--environment=env_1", "--folder=fld_1", "--", "/a.env"], 495, 4 << 20),
        ({ _ = try await $0.exportSecrets(of: root, as: .json, to: "/tmp/x=\"y\".json", locations: 4) },
         ["export", "--json", "--yes", "--project=prj_1", "--environment=env_1", "--output=/tmp/x=\"y\".json"], 225, 65_536),
        ({ _ = try await $0.exportSecrets(of: inFolder, as: .dotenv, to: "/tmp/x.env", locations: 1) },
         ["export", "--yes", "--project=prj_1", "--environment=env_1", "--folder=fld_1", "--output=/tmp/x.env"], 135, 65_536),
    ]

    @Test(arguments: argumentCases.indices)
    func argumentsAreExact(_ index: Int) async {
        let (call, arguments, timeout, limit) = Self.argumentCases[index]
        let (client, runner) = ending(1)
        await #expect(throws: VaultError.self) { try await call(client) }
        #expect(runner.requests.map(\.arguments) == [arguments])
        #expect(runner.requests.first?.timeout == timeout)
        #expect(runner.requests.first?.stdoutLimit == limit)
        #expect(runner.requests.first?.standardInput == nil)
    }

    @Test(arguments: ["", " ", "a.env", "-", "-x", "--yes", "./a.env", "~/a.env", "/a\nb.env", "/a\u{0}", "/a\u{1B}[2J", "/" + String(repeating: "x", count: 1024)])
    func aPathThatCannotBeSentRunsNothing(_ path: String) async {
        let (client, runner) = ending(0)
        let calls: [Call] = [
            { _ = try await $0.importPlan(of: path, into: root) },
            { _ = try await $0.importSecrets(from: path, into: root, existing: .replace) },
            { _ = try await $0.exportSecrets(of: root, as: .dotenv, to: path, locations: 1) },
            { _ = try await $0.exportSecrets(of: root, as: .json, to: path, locations: 1) },
        ]
        for call in calls {
            do {
                try await call(client)
                Issue.record("did not throw")
            } catch {
                guard case .invalidInput = error as? VaultError else { Issue.record("threw \(error)"); return }
            }
        }
        #expect(runner.requests.isEmpty)
    }

    /// Without a file the CLI prints every value.
    @Test func anExportAlwaysHasOneFile() throws {
        for format in ExportFormat.allCases {
            for place in [root, inFolder] {
                let output = try ProjectArguments.exportSecrets(of: place, as: format, to: "/x").filter { $0.hasPrefix("--output") }
                #expect(output == ["--output=/x"])
            }
        }
        let empty = EnvironmentPlace(projectID: "prj_1", environmentID: "env_1", folderID: "")
        #expect(throws: VaultError.self) { try ProjectArguments.exportSecrets(of: empty, as: .json, to: "/x") }
        #expect(throws: VaultError.self) { try ProjectArguments.importPlan(of: "/x", into: empty) }
    }

    // MARK: Answers

    @Test func readsAPlan() async throws {
        let invalid = #"[{"key":"line 6","reason":"Expected KEY=value"},{"key":"a\u202Eb\u001b","reason":"Invalid\nkey"}]"#
        let text = document(created: ["NEW", "PORT"], unchanged: ["SAME", "SAME_2"], conflicts: ["API_URL"], invalid: invalid)
        let plan = try await ending(0, stdout: text).0.importPlan(of: "/a.env", into: root)
        #expect(plan == ImportPlan(environment: "production", created: ["NEW", "PORT"], conflicts: ["API_URL"], unchanged: 2,
                                   invalid: [.init(key: "line 6", reason: "Expected KEY=value"), .init(key: "a b", reason: "Invalid key")]))
        #expect(plan.writes(.keep) == 2 && plan.writes(.replace) == 3)
        #expect(plan.hasLinesWithoutAssignment)
        let reasons = ["Value cannot be empty", "A value that spans lines needs quotes", "Duplicate key (first occurrence kept)"]
        #expect(!ImportPlan(environment: "production", invalid: reasons.map { .init(key: "line 2", reason: $0) }).hasLinesWithoutAssignment)
        let long = try await ending(0, stdout: document(folder: #""Web app""#, created: [String(repeating: "K", count: 9_000)])).0
            .importPlan(of: "/a.env", into: inFolder)
        #expect(long.folder == "Web app" && long.created.first?.count == 320)
    }

    @Test func aPlanOfSomethingElseIsRefused() async {
        for text in ["", "{}", document("imported"), document(project: "prj_2"), document(folder: #""Web app""#), document(invalid: #"["x"]"#)] {
            await #expect(throws: VaultError.invalidOutput) { _ = try await ending(0, stdout: text).0.importPlan(of: "/a.env", into: root) }
        }
        await #expect(throws: VaultError.invalidOutput) { _ = try await ending(0, stdout: document()).0.importPlan(of: "/a.env", into: inFolder) }
    }

    @Test func aPlanHasALimit() async throws {
        func plan(_ count: Int) -> String { document(created: (0..<count - 1).map { "K\($0)" }, unchanged: ["SAME"]) }
        #expect(try await ending(0, stdout: plan(5_000)).0.importPlan(of: "/a.env", into: root).created.count == 4_999)
        let tooLarge = VaultError.invalidInput("This file has too many entries to import. An environment holds up to 1,024 secrets.")
        await #expect(throws: tooLarge) { _ = try await ending(0, stdout: plan(5_001)).0.importPlan(of: "/a.env", into: root) }
        let runner = MockRunner { _ in throw CommandRunnerError.outputLimitExceeded }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in [:] })
        await #expect(throws: tooLarge) { _ = try await client.importPlan(of: "/a.env", into: root) }
        await #expect(throws: VaultError.outcomeUnknown) { _ = try await client.importSecrets(from: "/a.env", into: root, existing: nil) }
    }

    @Test func countsWhatAnImportDid() async throws {
        let text = document("imported", created: ["A", "B"], updated: ["C"], unchanged: ["D"], skipped: ["E", "F"], invalid: #"[{"key":"line 1","reason":"x"}]"#)
        let result = try await ending(0, stdout: text).0.importSecrets(from: "/a.env", into: root, existing: .replace)
        #expect(result == ImportResult(created: 2, updated: 1, skipped: 2, unchanged: 1, invalid: 1) && result.written == 3)
        for text in ["", document(), document("imported", project: "prj_2"), document("imported", conflicts: ["A"])] {
            await #expect(throws: VaultError.outcomeUnknown) {
                _ = try await ending(0, stdout: text).0.importSecrets(from: "/a.env", into: root, existing: nil)
            }
        }
    }

    static let importRefusals: [(code: String, message: String, error: VaultError)] = [
        ("invalid_option", "1 secret already exists with a different value. Re-run with --overwrite or --skip-existing.", .reviewChanged),
        ("invalid_option", "2 secrets already exist with different values. Re-run with --overwrite or --skip-existing.", .reviewChanged),
        ("failed", "Import failed: data must be a non-empty string", .invalidInput(RelicCLIClient.emptyValueSentence)),
        ("failed", "Import failed: data is empty", .invalidInput("Import failed: data is empty")),
        ("failed", "Import stopped after 100 of 101 secrets: Not logged in. Run `relic login` first.",
         .commandFailed(status: 1, detail: "Import stopped after 100 of 101 secrets: Not logged in. Run `relic login` first.")),
        ("failed", "File not found: /tmp/not logged in/project not found/.env", .commandFailed(status: 1, detail: "File not found.")),
        ("failed", "EACCES: permission denied, open '/tmp/not logged in/.env'", .commandFailed(status: 1, detail: "EACCES: permission denied")),
        ("failed", "EPERM: operation not permitted, open '/Users/x/Documents/.env'", .commandFailed(status: 1, detail: RelicCLIClient.noAccessSentence)),
        ("environment_not_found", #"Environment "env_1" not found in "Shop". Available: dev"#, .notFound(.environment, detail: nil)),
        ("folder_not_found", #"Folder "fld_1" not found in "dev". Create it in the TUI first. Available: none"#, .notFound(.folder, detail: nil)),
        ("permission_denied", "Import failed: This project is shared with you as read-only. Ask the owner to make changes.",
         .readOnly(detail: "Import failed: This project is shared with you as read-only. Ask the owner to make changes.")),
        ("password_required", "No password available.", .cliLocked(detail: "No password available.")),
        ("invalid_option", "unknown option '--dry-run'", .unsupportedCLI),
    ]

    @Test(arguments: importRefusals.indices)
    func aRefusedImportSaysWhy(_ index: Int) async {
        let (code, message, error) = Self.importRefusals[index]
        await #expect(throws: error) { _ = try await refusing(code, message).importSecrets(from: "/a.env", into: root, existing: nil) }
    }

    @Test func aRefusedPlanSaysWhy() async {
        for (code, message, error) in [
            ("failed", "File not found: /tmp/relic login/.env", VaultError.commandFailed(status: 1, detail: "File not found.")),
            ("failed", "Invalid JSON", .commandFailed(status: 1, detail: "Invalid JSON")),
            ("folder_not_found", #"Folder "fld_1" not found in "dev"."#, .notFound(.folder, detail: nil)),
            ("not_logged_in", "Not logged in.", .signedOut(detail: "Not logged in.")),
        ] {
            await #expect(throws: error) { _ = try await refusing(code, message).importPlan(of: "/a.env", into: root) }
        }
    }

    // MARK: Export

    @Test(arguments: ExportFormat.allCases)
    func anExportPrintsNothing(_ format: ExportFormat) async throws {
        _ = try await ending(0, stderr: "✔ Exported 2 secrets").0.exportSecrets(of: root, as: format, to: "/x", locations: 1)
        for (status, stdout) in [(Int32(0), "API_KEY=\"synthetic-value\"\n"), (0, "\n"), (1, "API_KEY=\"synthetic-value\"\n"), (0, "{}")] {
            do {
                _ = try await ending(status, stdout: stdout).0.exportSecrets(of: root, as: format, to: "/x", locations: 1)
                Issue.record("did not throw for \(stdout)")
            } catch {
                #expect(!"\(error)".contains("synthetic"))
            }
        }
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await ending(0, stdout: "x").0.exportSecrets(of: root, as: format, to: "/x", locations: 1)
        }
    }

    @Test func anExportSaysThatKeysRepeat() async throws {
        let warning = "These keys appear more than once, and most tools keep only the last: API_KEY. Use --folder or --json to keep them apart."
        for (stderr, format, repeats) in [
            ("- Decrypting...\n⚠ \(warning)\n✔ Exported 2 secrets\n", .dotenv, true), ("‼ \(warning)\n", .dotenv, true), (warning, .dotenv, true),
            ("⚠ \(warning)\n", .json, false), ("✔ Exported 2 secrets from \"These keys appear more than once\"\n", .dotenv, false), ("", .dotenv, false),
        ] as [(String, ExportFormat, Bool)] {
            let report = try await ending(0, stderr: stderr).0.exportSecrets(of: root, as: format, to: "/x", locations: 2)
            #expect(report == ExportReport(repeatsKeys: repeats), "\(stderr)")
        }
    }

    private static let progress = """
    - Checking authentication...
    - Decrypting on this device...
    ⚠ These keys appear more than once, and most tools keep only the last: NOT_LOGGED_IN, ✖ X. Use --folder.

    """

    static let exportRefusals: [(code: String, message: String, error: VaultError)] = [
        ("grant_required", "Environment not logged in is protected. Request time-limited access with `relic access request`.",
         .protectedEnvironment(detail: "Environment not logged in is protected. Request time-limited access with `relic access request`.")),
        ("password_required", "No password set on this device. Run `relic password unlock` to save your master password.",
         .cliLocked(detail: "No password set on this device. Run `relic password unlock` to save your master password.")),
        ("password_incorrect", "Failed to decrypt project key. Your stored password may be incorrect.",
         .passwordIncorrect(detail: "Failed to decrypt project key. Your stored password may be incorrect.")),
        ("no_keys", "No encryption keys found. Run `relic password set` to create them.",
         .noKeys(detail: "No encryption keys found. Run `relic password set` to create them.")),
        ("not_logged_in", "Not logged in. Run `relic login` first.", .signedOut(detail: "Not logged in. Run `relic login` first.")),
        ("project_inaccessible", "This project is archived", .readOnly(detail: "This project is archived")),
        ("environment_not_found", #"Environment "env_1" not found. Available: dev"#, .notFound(.environment, detail: nil)),
        ("folder_not_found", #"Folder "fld_1" not found. Available: none"#, .notFound(.folder, detail: nil)),
        ("failed", #"Failed to decrypt "KEY". Nothing was exported."#,
         .commandFailed(status: 1, detail: #"Failed to decrypt "KEY". Nothing was exported."#)),
        ("failed", "ENOENT: no such file or directory, open '/tmp/not logged in/.a.env.1.tmp'",
         .commandFailed(status: 1, detail: "ENOENT: no such file or directory")),
        ("failed", "EISDIR: illegal operation on a directory, rename '/a' -> '/not signed in'",
         .commandFailed(status: 1, detail: "EISDIR: illegal operation on a directory")),
        ("failed", "EPERM: operation not permitted, open '/Users/x/Desktop/.a.env.1.tmp'",
         .commandFailed(status: 1, detail: RelicCLIClient.noAccessSentence)),
        ("failed", "Path is a directory: rm returned EISDIR (is a directory) /tmp/not logged in",
         .commandFailed(status: 1, detail: "EISDIR: is a directory")),
        ("failed", "Operation not permitted: rm returned EPERM (operation not permitted) /Users/x/Documents/not signed in.env",
         .commandFailed(status: 1, detail: RelicCLIClient.noAccessSentence)),
    ]

    /// Both formats come to the same error, the one from its code and the other from its text.
    @Test(arguments: exportRefusals.indices)
    func aRefusedExportSaysWhy(_ index: Int) async {
        let (code, message, error) = Self.exportRefusals[index]
        await #expect(throws: error) { _ = try await refusing(code, message).exportSecrets(of: root, as: .json, to: "/x", locations: 1) }
        for mark in ["✖", "×"] {
            await #expect(throws: error) {
                _ = try await ending(1, stderr: Self.progress + "\(mark) \(message)\n").0.exportSecrets(of: root, as: .dotenv, to: "/x", locations: 1)
            }
        }
    }

    @Test func onlyTheMarkedLineOfAnExportIsRead() async {
        await #expect(throws: VaultError.commandFailed(status: 1, detail: nil)) {
            _ = try await ending(1, stderr: Self.progress).0.exportSecrets(of: root, as: .dotenv, to: "/x", locations: 1)
        }
        for text in ["error: unknown command 'export'", "error: unknown option '--output'"] {
            await #expect(throws: VaultError.unsupportedCLI) {
                _ = try await ending(1, stderr: text).0.exportSecrets(of: root, as: .dotenv, to: "/x", locations: 1)
            }
        }
    }

    /// CLI 0.16.1 knows environments by name only and marks no line.
    @Test func anExportFindsAnUnmarkedUnknownEnvironment() async {
        let text = "- Checking authentication...\nEnvironment \"env_1\" not found. Available: production\n"
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) {
            _ = try await ending(1, stderr: text).0.exportSecrets(of: root, as: .dotenv, to: "/x", locations: 1)
        }
    }

    @Test func suggestsAFileName() {
        func name(_ environment: String, _ folder: String? = nil, _ format: ExportFormat = .dotenv) -> String {
            format.fileName(environment: ListedName(environment), folder: folder.map(ListedName.init))
        }
        #expect(name("production") == "production.env")
        #expect(name("production", "Web app", .json) == "production-Web app.json")
        #expect(name("a/b:c\\d\n") == "a-b-c-d.env")
        #expect(name("..") == "environment.env")
        #expect(name(" ../../etc") == "-..-etc.env")
        #expect(name(String(repeating: "é", count: 400)).utf8.count <= 204)
        #expect(ExportFormat.json.renaming("production.env") == "production.json")
        #expect(ExportFormat.dotenv.renaming("production.JSON") == "production.env")
        #expect(ExportFormat.dotenv.renaming("production.env") == "production.env")
        #expect(ExportFormat.json.renaming("notes.txt") == "notes.txt.json")
        #expect(ExportFormat.json.renaming(".env") == ".env.json" && ExportFormat.dotenv.renaming(".env.json") == ".env")
    }
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let vault: VaultStore
    let store: ProjectStore
    let prompt = MockAuthenticator()

    init(isProtected: Bool? = false, isArchived: Bool = false) async {
        let folders = ["fld_1", "fld_2"].map { ProjectFolder(id: $0, name: ListedName("Web \($0)")) }
        let client = MockProjectClient(projects: [Project(id: "prj_1", name: ListedName("Shop"), isArchived: isArchived, environments: [
            ProjectEnvironment(id: "env_1", name: ListedName("production"), folders: folders, isProtected: isProtected),
        ])])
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
}

@MainActor
@Suite("Import and export in the store")
struct ImportExportStoreTests {
    private let plain = ImportPlan(environment: "production", created: ["NEW_KEY"])
    private let conflicting = ImportPlan(environment: "production", created: ["NEW_KEY"], conflicts: ["API_KEY"])

    @Test func aPlanChangesNothing() async throws {
        let setup = await Setup(), store = setup.store
        #expect(try await store.importPlan(of: "/a.env", into: "env_1") == plain)
        #expect(try await store.importPlan(of: "/a.env", into: "env_1", folder: "fld_2") == plain)
        #expect(await setup.calls == ["plan /a.env env_1", "plan /a.env env_1/fld_2"])
        #expect(!store.isChanging)
        await setup.client.resetCalls()
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) { _ = try await store.importPlan(of: "/a.env", into: "env_1", folder: "fld_9") }
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { _ = try await store.importPlan(of: "/a.env", into: "env_9") }
        await #expect(throws: VaultError.self) { _ = try await store.importPlan(of: "a.env", into: "env_1") }
        #expect(await setup.calls.isEmpty)
        await setup.client.setPlan(.failure(.notFound(.folder, detail: nil)))
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) { _ = try await store.importPlan(of: "/a.env", into: "env_1") }
        #expect(await setup.calls == ["plan /a.env env_1", "project prj_1"])
        #expect(setup.prompt.calls == 0)
    }

    @Test func aLockEndsAPlan() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("plan")
        let loading = Task { try await store.importPlan(of: "/a.env", into: "env_1") }
        await setup.holding("plan")
        setup.vault.lock()
        await setup.client.release("plan")
        await #expect(throws: VaultError.locked) { _ = try await loading.value }
        await #expect(throws: VaultError.locked) { _ = try await store.importPlan(of: "/a.env", into: "env_1") }
        await #expect(throws: VaultError.locked) { _ = try await store.importSecrets(from: "/a.env", into: "env_1", plan: plain, existing: .keep) }
        await #expect(throws: VaultError.locked) { _ = try await store.exportSecrets(of: "env_1", as: .json, to: "/a.json") }
        #expect(setup.prompt.calls == 0)
    }

    @Test func anImportLoadsTheSecretsAgain() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("import")
        let running = Task { try await store.importSecrets(from: "/a.env", into: "env_1", plan: plain, existing: .replace) }
        await setup.holding("import")
        await #expect(throws: VaultError.busy) { _ = try await store.importPlan(of: "/a.env", into: "env_1") }
        await #expect(throws: VaultError.busy) { _ = try await store.exportSecrets(of: "env_1", as: .json, to: "/a.json") }
        await setup.client.release("import")
        #expect(try await running.value == ImportResult(created: 1))
        // No choice was asked for, so none is sent.
        #expect(await setup.calls.sorted() == ["import /a.env env_1 none", "plan /a.env env_1", "report prj_1", "secrets production"])
        #expect(setup.prompt.calls == 0)

        await setup.client.setPlan(.success(conflicting))
        await setup.client.resetCalls()
        _ = try await store.importSecrets(from: "/a.env", into: "env_1", folder: "fld_1", plan: conflicting, existing: .keep)
        #expect(await setup.calls.prefix(2) == ["plan /a.env env_1/fld_1", "import /a.env env_1/fld_1 keep"])
        await setup.client.resetCalls()
        _ = try await store.importSecrets(from: "/a.env", into: "env_1", plan: conflicting, existing: .replace)
        #expect(await setup.calls.prefix(2) == ["plan /a.env env_1", "import /a.env env_1 replace"])
    }

    /// What is written is what the sheet showed.
    @Test(arguments: [ExistingSecrets.keep, .replace])
    func anotherPlanWritesNothing(_ existing: ExistingSecrets) async {
        let setup = await Setup()
        let invalid = [ImportPlan.Invalid(key: "line 2", reason: "Expected KEY=value")]
        func plan(created: [String] = ["NEW"], conflicts: [String] = ["API_KEY"], unchanged: Int = 1,
                  invalid: [ImportPlan.Invalid] = invalid) -> ImportPlan {
            ImportPlan(environment: "production", created: created, conflicts: conflicts, unchanged: unchanged, invalid: invalid)
        }
        for now in [plan(created: ["NEW", "NEWER"]), plan(created: []), plan(conflicts: ["API_KEY", "OTHER"]), plan(conflicts: []),
                    plan(unchanged: 2), plan(invalid: [])] {
            await setup.client.resetCalls()
            await setup.client.setPlan(.success(now))
            await #expect(throws: VaultError.reviewChanged) {
                _ = try await setup.store.importSecrets(from: "/a.env", into: "env_1", plan: plan(), existing: existing)
            }
            #expect(await setup.calls.contains { $0.hasPrefix("import") } == false)
            #expect(await setup.calls.contains("secrets production"))
        }
    }

    @Test func aFailedCheckWritesNothing() async {
        let setup = await Setup()
        await setup.client.setPlan(.failure(.commandFailed(status: 1, detail: "File not found.")))
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "File not found.")) {
            _ = try await setup.store.importSecrets(from: "/a.env", into: "env_1", plan: plain, existing: .keep)
        }
        #expect(await setup.calls.contains { $0.hasPrefix("import") } == false)
    }

    @Test func aLockBetweenTheTwoRunsWritesNothing() async {
        let setup = await Setup(), store = setup.store
        await setup.client.setPlan(.success(conflicting))
        await setup.client.hold("plan")
        let running = Task { try await store.importSecrets(from: "/a.env", into: "env_1", plan: conflicting, existing: .replace) }
        await setup.holding("plan")
        setup.vault.lock()
        await setup.vault.unlock()
        await setup.client.release("plan")
        await #expect(throws: VaultError.locked) { _ = try await running.value }
        #expect(await setup.calls.contains { $0.hasPrefix("import") } == false)
    }

    @Test func aFailedImportLoadsTheSecretsAgain() async {
        let setup = await Setup()
        for error in [VaultError.commandFailed(status: 1, detail: "Import stopped after 100 of 101 secrets: x"), .reviewChanged,
                      .invalidInput("x"), .outcomeUnknown] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { _ = try await setup.store.importSecrets(from: "/a.env", into: "env_1", plan: plain, existing: .keep) }
            #expect(await setup.calls.sorted() == ["import /a.env env_1 none", "plan /a.env env_1", "project prj_1", "report prj_1", "secrets production"])
        }
    }

    @Test func anExportCountsItsPlacesAndLoadsNothing() async throws {
        for (isProtected, folder, call) in [
            (false, nil, "export env_1 json /a.json 3"), (nil, nil, "export env_1 json /a.json 3"),
            (true, nil, "export env_1 json /a.json 1"), (false, "fld_1", "export env_1/fld_1 json /a.json 1"),
        ] as [(Bool?, String?, String)] {
            let setup = await Setup(isProtected: isProtected)
            _ = try await setup.store.exportSecrets(of: "env_1", folder: folder, as: .json, to: "/a.json")
            _ = try await setup.store.exportSecrets(of: "env_1", folder: folder, as: .json, to: "/a.json")
            #expect(await setup.calls == [call, call])
            #expect(setup.prompt.calls == 2)
        }
    }

    @Test func anExportPassesTheReportOn() async throws {
        let setup = await Setup()
        await setup.client.setExported(ExportReport(repeatsKeys: true))
        #expect(try await setup.store.exportSecrets(of: "env_1", as: .dotenv, to: "/a.env") == ExportReport(repeatsKeys: true))
    }

    @Test func anExportThatDoesNotFindAListedEnvironmentNeedsANewerCLI() async {
        let setup = await Setup()
        await setup.client.setChangeError(.notFound(.environment, detail: nil))
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await setup.store.exportSecrets(of: "env_1", as: .json, to: "/a.json") }
        await setup.client.setTree(.success(ProjectTree(projects: [Project(id: "prj_1", name: ListedName("Shop"), environments: [])])))
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) {
            _ = try await setup.store.exportSecrets(of: "env_1", as: .json, to: "/a.json")
        }
    }

    @Test func anExportThatCannotRunAsksNobody() async {
        let archived = await Setup(isArchived: true)
        await #expect(throws: VaultError.self) { _ = try await archived.store.exportSecrets(of: "env_1", as: .json, to: "/a.json") }
        let setup = await Setup()
        await #expect(throws: VaultError.self) { _ = try await setup.store.exportSecrets(of: "env_1", as: .json, to: "a.json") }
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) {
            _ = try await setup.store.exportSecrets(of: "env_1", folder: "fld_9", as: .json, to: "/a.json")
        }
        #expect(archived.prompt.calls == 0 && setup.prompt.calls == 0)
        #expect(await setup.calls.isEmpty)
        #expect(AuthenticationReason.export(ListedName("production"), folder: ListedName("Web"), project: ListedName("Shop"))
                == "export the values of production/Web in Shop")
    }
}
