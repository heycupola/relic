import Foundation
import Testing
@testable import RelicDesktopCore

private let dev = PlaceAddress(projectID: "prj_1", environment: "Development")
private let inFolder = PlaceAddress(projectID: "prj_1", environment: "dev", folder: "Web app")
private let created = "2026-01-31T12:00:00.000Z", expires = "2099-01-31T12:00:00.000Z"

private func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
}

/// A preview as the CLI prints it.
private func row(_ name: String = "feature-a", _ changes: [String: Any] = [:]) -> [String: Any] {
    ["name": name, "sourceEnvironment": "development", "folder": NSNull(), "keys": ["B", "A"], "expiresAt": expires,
     "createdAt": created].merging(changes) { $1 }
}

private func list(_ rows: [Any], project: String = "prj_1") -> String {
    json(["projectId": project, "previews": rows])
}

private func draft(_ name: String = "feature-a", _ place: PlaceAddress = dev, keys: [String] = ["A", "B"],
                   _ lifetime: PreviewRules.Lifetime = .h24) -> PreviewDraft {
    PreviewDraft(name: name, place: place, keys: keys, lifetime: lifetime)
}

private func refusing(_ code: String, _ message: String) -> RelicCLIClient {
    answering(String(decoding: ProjectFixtures.error(code, message), as: UTF8.self), status: 1).0
}

private func keys(_ count: Int) -> [String] { (0..<count).map { "K\($0)" } }

@Suite("Preview rules")
struct PreviewRuleTests {
    @Test func aNameHasTheFormOfTheServer() {
        for name in ["a", "7", "a-b", "a--b", "0-0", "feature-a", String(repeating: "a", count: 40)] {
            #expect(PreviewRules.nameProblem(name) == nil, "\(name)")
        }
        #expect(PreviewRules.nameProblem("") == .empty)
        for name in ["-", "-a", "a-", "A", "Feature", "a b", " a", "a\n", "a_b", "a.b", "é", "e\u{301}", "ａ",
                     "--yes", "Dev", String(repeating: "a", count: 41)] {
            #expect(PreviewRules.nameProblem(name) == .form, "\(name)")
        }
    }

    @Test func someNamesAreReservedAndOthersTaken() {
        let reserved = ["dev", "development", "local", "prod", "production", "staging", "stage", "test", "ci"]
        #expect(PreviewRules.reservedNames.sorted() == reserved.sorted())
        for name in reserved { #expect(PreviewRules.nameProblem(name, taken: reserved) == .reserved) }
        #expect(PreviewRules.nameProblem("a", taken: ["b", "a"]) == .taken)
        #expect(PreviewRules.nameProblem("a", taken: ["ab"]) == nil)
        #expect(PreviewRules.nameProblem("dev-1") == nil)
    }

    @Test func aSourceIsAnOpenDevelopmentEnvironment() {
        func isSource(_ name: String, protected: Bool? = nil) -> Bool {
            PreviewRules.isSource(ProjectEnvironment(id: "env_1", name: ListedName(name), isProtected: protected))
        }
        for name in ["dev", "development", "local", "Dev", "LOCAL"] {
            #expect(isSource(name))
            #expect(isSource(name, protected: false))
            #expect(!isSource(name, protected: true))
        }
        for name in ["production", "dev-2", " dev", "dev ", "staging", ""] { #expect(!isSource(name)) }
    }

    @Test func aKeyHasTheFormOfTheServer() {
        for key in ["A", "a", "_", "_x", "API_KEY", "a.b-c", "PATHS", "HOME_URL", "MY_PATH", "LDAP", "RELIC",
                    String(repeating: "A", count: 256)] {
            #expect(PreviewRules.canHold(key), "\(key)")
        }
        for key in ["", "1A", ".a", "-a", "A B", "A,B", "A*", "é", "A\n", "A\u{212A}",
                    String(repeating: "A", count: 257)] {
            #expect(!PreviewRules.canHold(key), "\(key.debugDescription)")
        }
    }

    /// The two lists of `accessRequestSchema.ts` as text. A change there has to come here too.
    @Test func reservedKeysAreTheOnesOfTheServer() throws {
        let names = """
            PATH PATHEXT HOME USER LOGNAME SHELL TERM LANG LC_ALL LC_CTYPE TMPDIR TMP TEMP TZ PWD OLDPWD IFS CDPATH
            SHELLOPTS BASHOPTS ENV BASH_ENV PS4 PROMPT_COMMAND COMSPEC SYSTEMROOT NODE_OPTIONS NODE_PATH BUN_OPTIONS
            PYTHONPATH PYTHONHOME PYTHONSTARTUP PERL5LIB PERL5OPT PERLLIB RUBYLIB RUBYOPT JAVA_TOOL_OPTIONS
            _JAVA_OPTIONS JDK_JAVA_OPTIONS CLASSPATH GIT_SSH GIT_SSH_COMMAND GIT_EXEC_PATH GIT_ASKPASS SSH_ASKPASS
            SSH_AUTH_SOCK __PROTO__ CONSTRUCTOR PROTOTYPE
            """.split(whereSeparator: \.isWhitespace).map(String.init)
        let prefixes = ["LD_", "DYLD_", "BASH_FUNC_", "RELIC_", "_RELIC_"]
        #expect(PreviewRules.reservedKeys == Set(names))
        #expect(PreviewRules.reservedKeyPrefixes == prefixes)
        for key in names + prefixes + prefixes.map({ $0 + "x" }) {
            for spelling in [key, key.lowercased(), key.capitalized] {
                #expect(!PreviewRules.canHold(spelling), "\(spelling)")
            }
        }

        // The server's own file, where the whole repository is checked out.
        let schema = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath().deletingLastPathComponent()
            .appending(path: "../../../../packages/backend/convex/lib/accessRequestSchema.ts").standardizedFileURL
        guard let source = try? String(contentsOf: schema, encoding: .utf8) else { return }
        let set = try #require(source.firstMatch(of: #/RESERVED_GRANT_NAMES = new Set<string>\(\[([^\]]*)\]/#)).1
        let start = try #require(source.firstMatch(of: #/RESERVED_GRANT_PREFIXES = \[([^\]]*)\]/#)).1
        #expect(set.matches(of: #/"([^"]+)"/#).map { String($0.1) } == names)
        #expect(start.matches(of: #/"([^"]+)"/#).map { String($0.1) } == prefixes)
    }

    @Test func aSelectionStopsAtTheMostAndHasNoTwins() {
        #expect(PreviewRules.selection(from: keys(60)) == keys(50))
        #expect(PreviewRules.selection(from: ["Key", "PATH", "KEY", "b", "key"]) == ["Key", "b"])
        #expect(!PreviewRules.canAdd("API_key", to: ["API_KEY"]))
        #expect(PreviewRules.canAdd("z", to: keys(49)))
        #expect(!PreviewRules.canAdd("z", to: keys(50)))
    }

    @Test func aLifetimeIsWhatTheCLITakes() {
        #expect(PreviewRules.Lifetime.allCases.map(\.rawValue) == ["30m", "1h", "8h", "24h", "3d", "7d"])
        #expect(PreviewRules.Lifetime.allCases.map(\.seconds) == [1_800, 3_600, 28_800, 86_400, 259_200, 604_800])
    }

    @Test func theCommandForTerminalHoldsANameAndAnID() {
        #expect(TerminalCommand.runPreview("feature-a", inProject: "prj_1") == "relic env run feature-a -p prj_1 -- ")
        for bad in ["", "-a", "a b", "A", "$(x)", "a;b", "a\n", String(repeating: "a", count: 41)] {
            #expect(TerminalCommand.runPreview(bad, inProject: "prj_1") == nil)
        }
        for bad in ["", "-prj", "a b", "$(x)", "a\n"] {
            #expect(TerminalCommand.runPreview("a", inProject: bad) == nil)
        }
    }
}

@Suite("Preview commands")
struct PreviewClientTests {
    // MARK: The list

    @Test func readsThePreviews() async throws {
        let (client, runner) = answering(list([
            row("b-10"),
            row("b-2", ["folder": "web\u{202E}app", "keys": ["A\nB"], "sourceEnvironment": "de\u{202E}v"]),
            row("b-2"),
        ]))
        let end = Date(timeIntervalSince1970: 4_073_544_000), start = Date(timeIntervalSince1970: 1_769_860_800)
        #expect(try await client.previews(ofProject: "prj_1") == PreviewList(previews: [
            Preview(name: "b-2", source: "de v", folder: "web app", keys: ["A B"], expiresAt: end, createdAt: start),
            Preview(name: "b-10", source: "development", keys: ["B", "A"], expiresAt: end, createdAt: start),
        ]))
        #expect(runner.requests.map(\.arguments) == [["env", "list", "--json", "--project=prj_1"]])
        #expect(runner.requests.map(\.timeout) == [45])
        #expect(try await answering(list([])).0.previews(ofProject: "prj_1") == PreviewList())
    }

    @Test func anOddPreviewIsCountedAndAnOddListRefused() async throws {
        let odd: [Any] = [row("A"), row(""), row("a b"), row("a", ["expiresAt": "soon"]), row("a", ["createdAt": 7]),
                          row("a", ["keys": keys(51)]), row("a", ["folder": 7]), 7, [String: Any]()]
        let partial = try await answering(list(odd + [row("a", ["keys": keys(50)])])).0.previews(ofProject: "prj_1")
        #expect(partial.previews.map(\.name) == ["a"])
        #expect(partial.omitted == odd.count)
        let many = (0..<200).map { row("p\($0)") }
        #expect(try await answering(list(many)).0.previews(ofProject: "prj_1").previews.count == 200)
        for text in ["", "[]", "{}", list([7]), list([row()], project: "prj_2"), list([], project: "PRJ_1"),
                     list(many + [row("a")]), list([]) + String(repeating: " ", count: 1024 * 1024)] {
            await #expect(throws: VaultError.invalidOutput) {
                _ = try await answering(text).0.previews(ofProject: "prj_1")
            }
        }
        await #expect(throws: VaultError.readOnly(detail: "No.")) {
            _ = try await refusing("permission_denied", "No.").previews(ofProject: "prj_1")
        }
    }

    // MARK: Arguments

    @Test func argumentsAreExact() async {
        let cases: [(call: @Sendable (RelicCLIClient) async throws -> Void, arguments: [String])] = [
            ({ try await $0.createPreview(draft()) },
             ["env", "create", "--json", "--project=prj_1", "--from=Development", "--keys=A,B", "--expires=24h",
              "--", "feature-a"]),
            ({ try await $0.createPreview(draft("x", inFolder, keys: ["a.b-c"], .m30)) },
             ["env", "create", "--json", "--project=prj_1", "--from=dev", "--keys=a.b-c", "--expires=30m",
              "--folder=Web app", "--", "x"]),
            ({ try await $0.deletePreview(named: "feature-a", inProject: "prj_1") },
             ["env", "delete", "--json", "--project=prj_1", "--", "feature-a"]),
        ]
        for (call, arguments) in cases {
            let (client, runner) = answering("", status: 1)
            await #expect(throws: VaultError.self) { try await call(client) }
            #expect(runner.requests.map(\.arguments) == [arguments])
            #expect(runner.requests.first?.timeout == 45)
            #expect(runner.requests.first?.stdoutLimit == 64 * 1024)
            #expect(runner.requests.first?.standardInput == nil)
        }
    }

    @Test func whatTheCLIWouldRefuseRunsNothing() async throws {
        let (client, runner) = answering("{}")
        let refused = [
            draft(""), draft("dev"), draft("A"), draft("--yes"), draft(keys: []), draft(keys: keys(51)),
            draft(keys: ["PATH"]), draft(keys: ["A,B"]), draft(keys: ["A", "a"]), draft(keys: ["A", "A"]),
            draft(keys: ["A", " B"]),
            draft("a", PlaceAddress(projectID: "prj_1", environment: "staging")),
            draft("a", PlaceAddress(projectID: "prj 1", environment: "dev")),
            draft("a", PlaceAddress(projectID: "prj_1", environment: "dev", folder: "")),
            draft("a", PlaceAddress(projectID: "prj_1", environment: "dev", folder: "a\nb")),
        ]
        var calls: [() async throws -> Void] = refused.map { draft in { try await client.createPreview(draft) } }
        calls += [{ try await client.deletePreview(named: "-a", inProject: "prj_1") },
                  { try await client.deletePreview(named: "a", inProject: "") },
                  { _ = try await client.previews(ofProject: "a b") }]
        for call in calls {
            do {
                try await call()
                Issue.record("did not throw")
            } catch {
                guard case .invalidInput = error as? VaultError else { Issue.record("threw \(error)"); continue }
            }
        }
        #expect(runner.requests.isEmpty)
        let most = "--keys=\(keys(50).joined(separator: ","))"
        #expect(try ProjectArguments.createPreview(draft(keys: keys(50))).contains(most))
    }

    // MARK: Answers

    @Test func creatingChecksItsAnswer() async throws {
        try await answering(json(row())).0.createPreview(draft())
        let there = json(row("x", ["sourceEnvironment": "dev", "folder": "web-app"]))
        try await answering(there).0.createPreview(draft("x", inFolder))
        let others: [[String: Any]] = [
            ["name": "feature-b"], ["sourceEnvironment": "Development"], ["sourceEnvironment": "dev"],
            ["folder": "api"], ["keys": ["A"]], ["keys": ["A", "B", "C"]], ["keys": ["A", "A"]], ["keys": ["A", "b"]],
            ["expiresAt": created], ["expiresAt": "soon"],
        ]
        for text in others.map({ json(row("feature-a", $0)) }) + ["", "{}"] {
            await #expect(throws: VaultError.outcomeUnknown, "\(text)") {
                try await answering(text).0.createPreview(draft())
            }
        }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await answering(json(row("x", ["sourceEnvironment": "dev"]))).0.createPreview(draft("x", inFolder))
        }
    }

    @Test func deletingChecksItsAnswer() async throws {
        let answer: [String: Any] = ["projectId": "prj_1", "name": "a", "deleted": true]
        try await answering(json(answer)).0.deletePreview(named: "a", inProject: "prj_1")
        let others: [[String: Any]] = [["projectId": "prj_2"], ["name": "b"], ["deleted": false], ["deleted": NSNull()]]
        for text in others.map({ json(answer.merging($0) { $1 }) }) + ["", "{}"] {
            await #expect(throws: VaultError.outcomeUnknown, "\(text)") {
                try await answering(text).0.deletePreview(named: "a", inProject: "prj_1")
            }
        }
    }

    // MARK: Refusals

    /// The sentences of the CLI and the server. Each is about the form.
    static let formRefusals: [(code: String, message: String)] = [
        ("failed", #"An environment named "qa" already exists in this project"#),
        ("failed", #"A preview named "qa" already exists. Delete it first."#),
        ("failed", "Protected environments can't be used as a preview source"),
        ("invalid_option", "A project can have at most 10 active previews"),
        ("invalid_option", "You can have at most 25 active previews"),
        ("environment_not_found", #"Environment "development" not found"#),
        ("folder_not_found", #"Folder "web-app" is ambiguous in development"#),
        ("secret_not_found", "Missing in development/api: A, B"),
    ]

    @Test(arguments: formRefusals.indices) func aRefusalOfTheFormSaysWhy(_ index: Int) async {
        let (code, message) = Self.formRefusals[index]
        await #expect(throws: VaultError.invalidInput(message)) {
            try await refusing(code, message).createPreview(draft())
        }
    }

    @Test func otherRefusalsMeanWhatTheyMeanElsewhere() async {
        let cases: [(String, String, VaultError)] = [
            ("permission_denied", "Not yours.", .readOnly(detail: "Not yours.")),
            ("plan_required", "Pro is required.", .planRequired(detail: "Pro is required.", upgradeURL: nil)),
            ("project_not_found", "Gone.", .notFound(.project, detail: "Gone.")),
            ("not_logged_in", "Log in.", .signedOut(detail: "Log in.")),
            ("failed", "Something else.", .commandFailed(status: 1, detail: "Something else.")),
        ]
        for (code, message, error) in cases {
            await #expect(throws: error) { try await refusing(code, message).createPreview(draft()) }
            await #expect(throws: error) {
                try await refusing(code, message).deletePreview(named: "a", inProject: "prj_1")
            }
        }
        await #expect(throws: VaultError.invalidInput("Missing in d v: A")) {
            try await refusing("secret_not_found", "Missing in d\u{202E}v: A").createPreview(draft())
        }
    }

    @Test func aMissingPreviewHasItsOwnSentence() async {
        let gone = VaultError.notFound(.preview, detail: nil)
        await #expect(throws: gone) {
            try await refusing("failed", #"Preview "a" not found."#).deletePreview(named: "a", inProject: "prj_1")
        }
        #expect(gone.title == "Preview not found")
        #expect(gone.message == "This preview no longer exists.")
        #expect(gone.saysListsAreOld)
    }

    /// What CLI 0.16.1 answers. It lists previews with `--json`, and makes and deletes them only as text.
    @Test func anOlderCLIIsTooOld() async {
        let runner = MockRunner { _ in
            CommandResult(status: 1, stderr: Data("error: unknown option '--json'\n".utf8))
        }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner,
                                    environment: { _ in ["PATH": "/usr/bin"] }, support: CLIOptionSupport(),
                                    sessionSupport: SessionSupport())
        await #expect(throws: VaultError.unsupportedCLI) { try await client.createPreview(draft()) }
        await #expect(throws: VaultError.unsupportedCLI) {
            try await client.deletePreview(named: "a", inProject: "prj_1")
        }
        // Nothing is run a second time without the option.
        #expect(runner.requests.count == 2)
    }

    @Test func aCommandWithoutAnAnswerMayHaveWorked() async {
        let runner = MockRunner { _ in throw VaultError.timedOut }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner,
                                    environment: { _ in ["PATH": "/usr/bin"] }, support: CLIOptionSupport(),
                                    sessionSupport: SessionSupport())
        await #expect(throws: VaultError.outcomeUnknown) { try await client.createPreview(draft()) }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await client.deletePreview(named: "a", inProject: "prj_1")
        }
        await #expect(throws: VaultError.timedOut) { _ = try await client.previews(ofProject: "prj_1") }
    }
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let prompt = MockAuthenticator(error: .authenticationFailed)
    let vault: VaultStore
    let store: ProjectStore

    init(_ project: Project = ProjectFixtures.project()) async {
        let client = MockProjectClient(projects: [project]), items = MockVaultClient()
        self.client = client
        vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: prompt, clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        await client.resetCalls()
    }

    func holding(_ call: String) async { while await !client.isHolding(call) { await Task.yield() } }
    var calls: [String] { get async { await client.calls } }
    func create(_ name: String = "a", from id: String = "env_2", folder: String? = nil) async throws {
        try await store.createPreview(named: name, from: id, folder: folder, keys: ["API_KEY"], lifetime: .h1)
    }
}

@MainActor
@Suite("Previews in the store")
struct PreviewStoreTests {
    private let one = PreviewList(previews: [ProjectFixtures.preview("a")], omitted: 1)

    @Test func thePreviewsAreLoadedOnce() async {
        let setup = await Setup(), store = setup.store
        await setup.client.setPreviews(.success(one))
        await setup.client.hold("previews")
        let loading = Task { await store.loadPreviews(ofProject: "prj_1") }
        await setup.holding("previews")
        #expect(store.previews["prj_1"]?.state == .loading)
        await store.loadPreviews(ofProject: "prj_1")
        await setup.client.release("previews")
        await loading.value
        let ready = ProjectStore.Previews(state: .ready, previews: one.previews, omitted: 1)
        #expect(store.previews == ["prj_1": ready])
        await store.loadPreviews(ofProject: "prj_1")
        #expect(await setup.calls == ["previews prj_1"])

        await setup.client.setPreviews(.failure(.network(detail: nil)))
        await store.reloadPreviews(ofProject: "prj_1")
        #expect(store.previews == ["prj_1": ProjectStore.Previews(state: .failed(.network(detail: nil)))])
        await setup.client.setPreviews(.success(one))
        await store.loadPreviews(ofProject: "prj_1")
        #expect(store.previews == ["prj_1": ready])
        await store.loadPreviews(ofProject: "prj_9")
        #expect(store.previews.count == 1)
    }

    @Test func anExpiredPreviewIsNotActive() {
        let end = Date(timeIntervalSince1970: 100)
        let previews = ProjectStore.Previews(state: .ready, previews: [
            ProjectFixtures.preview("a", expiresAt: end), ProjectFixtures.preview("b", expiresAt: end + 1),
        ])
        #expect(previews.active(at: end - 1).map(\.name) == ["a", "b"])
        #expect(previews.active(at: end).map(\.name) == ["b"])
    }

    @Test func everyChangeLoadsTheListAndAsksNobody() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setPreviews(.success(one))
        await store.loadPreviews(ofProject: "prj_1")
        await setup.client.resetCalls()
        try await setup.create()
        #expect(await setup.calls == ["create preview a prj_1 dev API_KEY 1h", "previews prj_1"])

        await setup.client.resetCalls()
        await setup.client.setPreviews(.success(PreviewList()))
        await setup.client.hold("previews")
        let deleting = Task { try await store.deletePreview("a", in: "prj_1") }
        await setup.holding("previews")
        // The rows stay until the new ones are here.
        #expect(store.previews["prj_1"]?.previews == one.previews)
        #expect(store.previews["prj_1"]?.isRefreshing == true)
        #expect(store.isChanging && store.guarded == nil)
        await #expect(throws: VaultError.busy) { try await setup.create() }
        await #expect(throws: VaultError.busy) { try await store.deletePreview("a", in: "prj_1") }
        await setup.client.release("previews")
        try await deleting.value
        #expect(!store.isChanging)
        #expect(store.previews["prj_1"] == ProjectStore.Previews(state: .ready))
        #expect(await setup.calls == ["delete preview a prj_1", "previews prj_1"])
        #expect(setup.prompt.calls == 0)
    }

    @Test func aFolderIsSentByItsName() async throws {
        let folder = ProjectFolder(id: "fld_1", name: ListedName("Web app"))
        let setup = await Setup(ProjectFixtures.project(environments: [
            ProjectEnvironment(id: "env_2", name: ListedName("Local"), folders: [folder]),
        ]))
        try await setup.create(folder: "fld_1")
        #expect(await setup.calls.first == "create preview a prj_1 Local/Web app API_KEY 1h")
        await #expect(throws: VaultError.notFound(.folder, detail: nil)) { try await setup.create(folder: "fld_9") }
    }

    @Test func aRefusedPreviewLoadsWhatItIsAbout() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadSecrets(in: "env_2")
        await store.loadPreviews(ofProject: "prj_1")
        await setup.client.resetCalls()
        await setup.client.setSecrets(.success(SecretList(secrets: [])))
        let refusal = VaultError.invalidInput("Missing in dev: API_KEY")
        await setup.client.setChangeError(refusal)
        await #expect(throws: refusal) { try await setup.create() }
        let calls = await setup.calls
        #expect(calls.first == "create preview a prj_1 dev API_KEY 1h")
        #expect(calls.contains("project prj_1") && calls.contains("secrets dev") && calls.last == "previews prj_1")
        #expect(store.contents["env_2"]?.secrets.isEmpty == true)

        await setup.client.resetCalls()
        let gone = VaultError.notFound(.preview, detail: nil)
        await setup.client.setChangeError(gone)
        await #expect(throws: gone) { try await store.deletePreview("a", in: "prj_1") }
        #expect(await setup.calls == ["delete preview a prj_1", "previews prj_1"])
    }

    @Test func whatTheAppKnowsRunsNothing() async {
        let environments = [ProjectEnvironment(id: "env_1", name: ListedName("dev"), isProtected: true),
                            ProjectEnvironment(id: "env_2", name: ListedName("dev"))]
        func project(shared: Bool = false, archived: Bool = false, restricted: Bool = false) -> Project {
            Project(id: "prj_1", name: ListedName("Shop"), isShared: shared, isArchived: archived,
                    environments: environments, isRestricted: restricted)
        }
        for refused in [project(shared: true), project(archived: true), project(restricted: true)] {
            let setup = await Setup(refused)
            await #expect(throws: VaultError.readOnly(detail: nil)) { try await setup.create() }
            #expect(await setup.calls.isEmpty)
        }
        let setup = await Setup(project())
        await #expect(throws: VaultError.self) { try await setup.create(from: "env_1") }
        await #expect(throws: VaultError.invalidInput("This name is reserved.")) { try await setup.create("ci") }
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { try await setup.create(from: "env_9") }
        await #expect(throws: VaultError.notFound(.project, detail: nil)) {
            try await setup.store.deletePreview("a", in: "prj_9")
        }
        #expect(await setup.calls.isEmpty)
        #expect(!setup.store.isChanging)
    }

    @Test func aLockAndClosingForgetThePreviews() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setPreviews(.success(one))
        for ends in [{ setup.vault.lock() }, { store.closePreviews(ofProject: "prj_1") }] {
            await setup.vault.unlock()
            await store.loadProjects()
            await store.loadPreviews(ofProject: "prj_1")
            #expect(store.previews["prj_1"]?.state == .ready)
            await setup.client.hold("previews")
            let late = Task { await store.reloadPreviews(ofProject: "prj_1") }
            await setup.holding("previews")
            ends()
            #expect(store.previews.isEmpty)
            await setup.client.release("previews")
            await late.value
            #expect(store.previews.isEmpty)
        }
        await setup.client.hold("create preview")
        let creating = Task { try await setup.create() }
        await setup.holding("create preview")
        setup.vault.lock()
        await setup.client.release("create preview")
        await #expect(throws: VaultError.locked) { try await creating.value }
        #expect(store.previews.isEmpty)
        await #expect(throws: VaultError.locked) { try await store.deletePreview("a", in: "prj_1") }
        await store.loadPreviews(ofProject: "prj_1")
        #expect(store.previews.isEmpty)
    }

    @Test func aProjectThatIsGoneLosesItsPreviews() async {
        let setup = await Setup(), store = setup.store
        await store.loadPreviews(ofProject: "prj_1")
        #expect(store.previews.count == 1)
        await setup.client.setTree(.success(ProjectTree(projects: [])))
        await store.reloadProjects()
        #expect(store.previews.isEmpty)
    }
}
