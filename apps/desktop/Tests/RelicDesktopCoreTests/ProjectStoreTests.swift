import Foundation
import Testing
@testable import RelicDesktopCore

/// A project store on an unlocked vault, with everything around it replaced.
@MainActor
private struct Setup {
    let client: MockProjectClient
    let clock: TestClock
    let timer: ManualTimer
    let clipboard = MockClipboard()
    let vault: VaultStore
    let store: ProjectStore

    init(client: MockProjectClient = MockProjectClient(), authenticator: any UserAuthenticating = MockAuthenticator()) async {
        let clock = TestClock()
        self.client = client
        self.clock = clock
        timer = ManualTimer(clock: clock)
        let items = MockVaultClient()
        vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(),
                           requiresAuthentication: { false }, now: { clock.now })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: authenticator,
                             clipboard: clipboard, timer: timer.timer, now: { clock.now })
        await vault.unlock()
    }

    /// Projects and the secrets of `env_1` are loaded, and the calls for it are forgotten.
    func opened() async -> Setup {
        await store.loadProjects()
        await store.loadSecrets(in: "env_1")
        await client.resetCalls()
        return self
    }

    func holding(_ call: String) async {
        while await !client.isHolding(call) { await Task.yield() }
    }

    var calls: [String] { get async { await client.calls } }
}

private let api = SecretRef(environmentID: "env_1", key: "API_KEY")
private let other = SecretRef(environmentID: "env_1", key: "OTHER")

@MainActor
@Suite("Project store")
struct ProjectStoreTests {
    // MARK: Loading

    @Test func loadsNothingWhileLocked() async {
        let setup = await Setup()
        setup.vault.lock()
        await setup.store.loadProjects()
        await setup.store.loadSecrets(in: "env_1")
        await setup.store.loadHistory(of: api)
        await setup.store.values.show(api)
        #expect(await setup.store.values.copy(api) == false)
        await #expect(throws: VaultError.locked) { try await setup.store.deleteSecret(api) }
        await #expect(throws: VaultError.locked) { try await setup.store.createProject(named: "x") }
        #expect(await setup.calls.isEmpty)
        #expect(setup.store.state == .idle)
        #expect(setup.store.values.state == .hidden)
    }

    @Test func loadsProjectsOnce() async {
        let setup = await Setup()
        await setup.store.loadProjects()
        await setup.store.loadProjects()
        #expect(setup.store.state == .ready)
        #expect(setup.store.projects.map(\.id) == ["prj_1"])
        #expect(setup.store.environment("env_2")?.project.id == "prj_1")
        #expect(setup.store.environment("env_9") == nil)
        #expect(await setup.calls == ["projects"])
        await setup.store.reloadProjects()
        #expect(await setup.calls == ["projects", "projects"])
        #expect(!setup.store.isRefreshing)
    }

    @Test func failedProjectsCanBeRetried() async {
        let setup = await Setup()
        await setup.client.setTree(.failure(.network(detail: nil)))
        await setup.store.loadProjects()
        #expect(setup.store.state == .failed(.network(detail: nil)))
        await setup.client.setTree(.success(ProjectTree(projects: [ProjectFixtures.project()], omitted: 2)))
        await setup.store.loadProjects()
        #expect(setup.store.state == .ready)
        #expect(setup.store.omitted == 2)
    }

    @Test func joinsSecretsWithTheRotationReport() async throws {
        let setup = await Setup(client: MockProjectClient(secrets: [
            ProjectFixtures.secretRow("API_KEY"), ProjectFixtures.secretRow("API_KEY", folder: "Web app"),
        ]))
        await setup.store.loadProjects()
        await setup.store.loadSecrets(in: "env_1")
        await setup.store.loadSecrets(in: "env_1")
        let content = try #require(setup.store.contents["env_1"])
        #expect(content.state == .ready)
        #expect(content.rotationState == .ready)
        #expect(content.secrets.map(\.rotation) == [ProjectFixtures.rotation, nil])
        #expect(!content.isRefreshing)
        #expect(await setup.calls.sorted() == ["projects", "report prj_1", "secrets production"])
        #expect(setup.store.contents["env_2"] == nil)
        await setup.store.loadSecrets(in: "env_9")
        #expect(setup.store.contents["env_9"] == nil)
    }

    @Test func theListShowsBeforeTheReportAndWithoutIt() async throws {
        let setup = await Setup()
        await setup.store.loadProjects()
        await setup.client.setReport(.failure(.commandFailed(status: 2, detail: nil)))
        await setup.client.hold("report")
        let loading = Task { await setup.store.loadSecrets(in: "env_1") }
        await setup.holding("report")
        while setup.store.contents["env_1"]?.state != .ready { await Task.yield() }
        #expect(setup.store.contents["env_1"]?.rotationState == .loading)
        await setup.client.release("report")
        await loading.value
        let content = try #require(setup.store.contents["env_1"])
        #expect(content.state == .ready)
        #expect(content.secrets.map(\.key.exact) == ["API_KEY"])
        #expect(content.rotationState == .failed(.commandFailed(status: 2, detail: nil)))
    }

    @Test func aFailedListDoesNotWaitForTheReport() async {
        let setup = await Setup()
        await setup.store.loadProjects()
        await setup.client.setSecrets(.failure(.timedOut))
        await setup.client.hold("report")
        await setup.store.loadSecrets(in: "env_1")
        #expect(setup.store.contents["env_1"]?.state == .failed(.timedOut))
        #expect(setup.store.contents["env_1"]?.secrets.isEmpty == true)
        await setup.holding("report")
        await setup.client.release("report")
        await setup.client.setSecrets(.success(SecretList(secrets: [])))
        await setup.store.loadSecrets(in: "env_1")
        #expect(setup.store.contents["env_1"]?.state == .ready)
    }

    @Test func onlyTheNewestLoadCounts() async {
        let setup = await Setup()
        await setup.client.hold("projects")
        let old = Task { await setup.store.loadProjects() }
        await setup.holding("projects")
        await setup.client.setTree(.success(ProjectTree(projects: [ProjectFixtures.project(name: "New")])))
        await setup.store.reloadProjects()
        await setup.client.release("projects")
        await old.value
        #expect(setup.store.projects.map(\.name.exact) == ["New"])
        #expect(setup.store.state == .ready)
        #expect(!setup.store.isRefreshing)
    }

    @Test func reloadDropsWhatIsGone() async {
        let setup = await Setup().opened()
        await setup.store.loadHistory(of: api)
        await setup.store.values.show(api)
        await setup.client.setTree(.success(ProjectTree(projects: [
            ProjectFixtures.project(environments: [ProjectFixtures.environment("env_2", "dev")]),
        ])))
        await setup.store.reloadProjects()
        #expect(setup.store.contents.isEmpty)
        #expect(setup.store.history == nil)
        #expect(setup.store.values.state == .hidden)
    }

    @Test func historyLoadsWithoutValues() async {
        let setup = await Setup().opened()
        await setup.store.loadHistory(of: api)
        #expect(setup.store.history == ProjectStore.History(ref: api, state: .loaded(ProjectFixtures.history())))
        #expect(await setup.calls == ["history API_KEY"])
        setup.store.closeHistory()
        #expect(setup.store.history == nil)
        await setup.store.loadHistory(of: SecretRef(environmentID: "env_9", key: "K"))
        #expect(setup.store.history?.state == .failed(.notFound(.environment, detail: nil)))
    }

    // MARK: Changes

    private static let secretReload = ["report prj_1", "secrets production"]

    @Test func everyChangeReloadsTheSmallestThing() async throws {
        let setup = await Setup().opened()
        let store = setup.store
        let changes: [(String, [String], () async throws -> Void)] = [
            ("set /NEW", Self.secretReload, { try await store.setSecret(SecretRef(environmentID: "env_1", key: "NEW"), to: SecretValue("v")) }),
            ("scope Web app/API_KEY client", Self.secretReload,
             { try await store.setScope(of: SecretRef(environmentID: "env_1", folder: "Web app", key: "API_KEY"), to: .client) }),
            ("delete API_KEY", Self.secretReload, { try await store.deleteSecret(api) }),
            ("restore API_KEY 1", Self.secretReload, { try await store.restoreSecret(api, toVersion: 1) }),
            ("history API_KEY", ["restore API_KEY 2"] + Self.secretReload, { _ = try await store.restoreDeletedSecret(api) }),
            ("rotation secret API_KEY 30", Self.secretReload, { try await store.setRotationPolicy(of: api, everyDays: 30) }),
            ("rotation environment production none", ["project prj_1"] + Self.secretReload,
             { try await store.setRotationPolicy(ofEnvironment: "env_1", everyDays: nil) }),
            ("rotation environment dev 7", ["project prj_1", "report prj_1"],
             { try await store.setRotationPolicy(ofEnvironment: "env_2", everyDays: 7) }),
            ("create environment qa", ["project prj_1"], { _ = try await store.createEnvironment(named: "qa", in: "prj_1") }),
            ("rename environment env_1 live", ["project prj_1"], { try await store.renameEnvironment("env_1", to: "live") }),
            ("delete environment env_2", ["project prj_1"], { try await store.deleteEnvironment("env_2") }),
            ("create folder API", ["project prj_1"], { _ = try await store.createFolder(named: "API", in: "env_1") }),
            ("rename folder fld_1 Web", ["project prj_1"] + Self.secretReload,
             { try await store.renameFolder("fld_1", in: "env_1", to: "Web") }),
            ("delete folder fld_1", ["project prj_1"], { try await store.deleteFolder("fld_1", in: "env_1") }),
            ("create project Site", ["project prj_new"], { _ = try await store.createProject(named: "Site") }),
            ("rename project prj_1 Store", ["project prj_1"], { try await store.renameProject("prj_1", to: "Store") }),
            ("move project prj_1 org_1", ["project prj_1"],
             { try await store.moveProject("prj_1", to: OrganizationPlacement(organizationID: "org_1")) }),
            ("access project prj_1 viewer", ["project prj_1"], { try await store.setOrganizationAccess(.viewer, of: "prj_1") }),
            ("archive project prj_1", ["project prj_1"], { try await store.archiveProject("prj_1") }),
            ("unarchive project prj_1", ["project prj_1"], { try await store.unarchiveProject("prj_1") }),
        ]
        for (call, reload, change) in changes {
            await setup.client.resetCalls()
            try await change()
            let calls = await setup.calls
            #expect(calls.first == call)
            #expect(calls.dropFirst().sorted() == reload.sorted(), "after \(call)")
            #expect(!store.isChanging)
            #expect(store.state == .ready)
        }
    }

    @Test func aReloadedProjectReplacesItsRow() async throws {
        let setup = await Setup(client: MockProjectClient(projects: [
            ProjectFixtures.project(), ProjectFixtures.project("prj_2", name: "Site", environments: []),
        ])).opened()
        await setup.client.setSingle(.success(ProjectFixtures.project(name: "Store")))
        try await setup.store.renameProject("prj_1", to: "Store")
        #expect(setup.store.projects.map(\.name.exact) == ["Store", "Site"])

        await setup.client.setSingle(.success(ProjectFixtures.project("prj_new", name: "New", environments: [])))
        #expect(try await setup.store.createProject(named: "New") == "prj_new")
        #expect(setup.store.projects.map(\.id) == ["prj_1", "prj_2", "prj_new"])

        await setup.client.setSingle(.failure(.notFound(.project, detail: nil)))
        try await setup.store.archiveProject("prj_2")
        #expect(setup.store.projects.map(\.id) == ["prj_1", "prj_new"])
        #expect(setup.store.contents["env_1"]?.state == .ready)
    }

    @Test func aChangeReloadsTheOpenHistory() async throws {
        let setup = await Setup().opened()
        await setup.store.loadHistory(of: api)
        await setup.client.resetCalls()
        try await setup.store.restoreSecret(api, toVersion: 1)
        #expect(await setup.calls.last == "history API_KEY")
        await setup.client.resetCalls()
        try await setup.store.deleteSecret(other)
        #expect(await !setup.calls.contains("history API_KEY"))
    }

    @Test func aNewScopeHidesTheValueAndReloadsTheOpenHistory() async throws {
        let setup = await Setup().opened()
        await setup.store.loadHistory(of: api)
        await setup.store.values.show(api)
        await setup.client.resetCalls()
        await setup.client.hold("scope")
        let change = Task { try await setup.store.setScope(of: api, to: .server) }
        await setup.holding("scope")
        #expect(setup.store.values.state == .hidden)
        await #expect(throws: VaultError.busy) { try await setup.store.setScope(of: other, to: .server) }
        await setup.client.release("scope")
        #expect(try await change.value)
        #expect(await setup.calls.last == "history API_KEY")
        #expect(await setup.calls.filter { $0.hasPrefix("scope") } == ["scope /API_KEY server"])

        await setup.client.resetCalls()
        await setup.client.setChangeError(.unsupportedCLI)
        await #expect(throws: VaultError.unsupportedCLI) { try await setup.store.setScope(of: api, to: .client) }
        #expect(await setup.calls == ["scope /API_KEY client"])
        setup.vault.lock()
        await #expect(throws: VaultError.locked) { try await setup.store.setScope(of: api, to: .client) }
        #expect(await setup.calls.count == 1)
    }

    @Test func replacingASecretMustBeIntended() async throws {
        let setup = await Setup()
        await setup.store.loadProjects()
        await #expect(throws: VaultError.invalidInput("Load this environment's secrets first.")) {
            try await setup.store.setSecret(api, to: SecretValue("v"), replacing: true)
        }
        await setup.store.loadSecrets(in: "env_1")
        await setup.client.resetCalls()
        await #expect(throws: VaultError.replacementNotConfirmed("API_KEY already exists here. Its old value stays in the history.")) {
            try await setup.store.setSecret(api, to: SecretValue("v"))
        }
        #expect(await setup.calls.isEmpty)
        // The same key in a folder is another secret.
        try await setup.store.setSecret(SecretRef(environmentID: "env_1", folder: "Web app", key: "API_KEY"), to: SecretValue("v"))
        try await setup.store.setSecret(api, to: SecretValue("v"), replacing: true)
        #expect(await setup.calls.filter { $0.contains("/API_KEY") } == ["set Web app/API_KEY", "replace /API_KEY"])

        await setup.client.setSecrets(.success(SecretList(secrets: [], omitted: 1)))
        await setup.store.reloadSecrets(in: "env_1")
        await #expect(throws: VaultError.replacementNotConfirmed("Some secrets here couldn't be read, so NEW may already exist.")) {
            try await setup.store.setSecret(SecretRef(environmentID: "env_1", key: "NEW"), to: SecretValue("v"))
        }
    }

    @Test func thePriceIsConfirmedForTheSameProjectOnly() async throws {
        let setup = await Setup().opened()
        let price = "Adding a project costs $2/month."
        let needed = VaultError.paymentConfirmationNeeded(price: price)
        await setup.client.setChangeError(needed)
        await #expect(throws: needed) { try await setup.store.createProject(named: "Shop", confirmedPrice: price) }
        #expect(await setup.calls == ["create project Shop"])
        await #expect(throws: needed) { try await setup.store.createProject(named: "Other", confirmedPrice: price) }
        await #expect(throws: needed) { try await setup.store.createProject(named: "Other", confirmedPrice: "Free") }
        #expect(await setup.calls.last == "create project Other")

        await setup.client.setChangeError(nil)
        await setup.client.resetCalls()
        try await setup.store.createProject(named: "Other", confirmedPrice: price)
        #expect(await setup.calls.first == "create project Other confirmed")
        // A confirmation counts once.
        await setup.client.resetCalls()
        try await setup.store.createProject(named: "Other", confirmedPrice: price)
        #expect(await setup.calls.first == "create project Other")
    }

    @Test func anUnclearCreationReloadsBeforeASecondTry() async {
        let setup = await Setup().opened()
        await setup.client.setChangeError(.outcomeUnknown)
        await setup.client.setTree(.failure(.network(detail: nil)))
        await #expect(throws: VaultError.outcomeUnknown) { try await setup.store.createProject(named: "Shop") }
        #expect(await setup.calls == ["create project Shop", "projects"])
        #expect(setup.store.state == .failed(.network(detail: nil)))
        await #expect(throws: VaultError.invalidInput("Load the projects first.")) {
            try await setup.store.createProject(named: "Shop")
        }
        #expect(await setup.calls.count == 2)
    }

    @Test func onlyDoubtfulFailuresReload() async {
        let setup = await Setup().opened()
        for (error, reloads) in [(VaultError.readOnly(detail: "x"), false), (.commandFailed(status: 1, detail: "x"), false),
                                 (.unsupportedCLI, false), (.rateLimited(retryAfterSeconds: 12), false),
                                 (.planRequired(detail: nil, upgradeURL: nil), false), (.notFound(.secret, detail: nil), true),
                                 (.network(detail: nil), true), (.outcomeUnknown, true),
                                 (.replacementNotConfirmed("x"), true)] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { try await setup.store.deleteSecret(api) }
            #expect(await (setup.calls.count > 1) == reloads, "\(error)")
        }
        #expect(!setup.store.isChanging)
    }

    @Test func changesRunOneAtATimeAlsoAcrossALock() async {
        let setup = await Setup().opened()
        await setup.client.hold("create project")
        let first = Task { try await setup.store.createProject(named: "Shop") }
        await setup.holding("create project")
        #expect(setup.store.isChanging)
        await #expect(throws: VaultError.busy) { try await setup.store.createProject(named: "Shop") }

        setup.vault.lock()
        await setup.vault.unlock()
        await setup.store.loadProjects()
        await #expect(throws: VaultError.busy) { try await setup.store.createProject(named: "Shop") }

        await setup.client.setTree(.success(ProjectTree(projects: [ProjectFixtures.project("prj_new")])))
        await setup.client.release("create project")
        await #expect(throws: VaultError.locked) { try await first.value }
        #expect(setup.store.projects.map(\.id) == ["prj_new"])
        #expect(!setup.store.isChanging)
    }

    @Test func missingObjectsNeverReachTheCLI() async {
        let setup = await Setup().opened()
        let gone = SecretRef(environmentID: "env_9", key: "K")
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { try await setup.store.deleteSecret(gone) }
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { try await setup.store.deleteEnvironment("env_9") }
        await #expect(throws: VaultError.notFound(.project, detail: nil)) { try await setup.store.archiveProject("prj_9") }
        #expect(await setup.calls.isEmpty)
    }

    // MARK: The person

    @Test func loadsTheAccountOnceAndNeverShowsAnError() async {
        let setup = await Setup()
        await setup.client.hold("account")
        let first = Task { await setup.store.loadAccount() }
        await setup.holding("account")
        await setup.store.loadAccount()
        await setup.client.release("account")
        await first.value
        await setup.store.loadAccount()
        #expect(setup.store.account == ProjectFixtures.account)
        #expect(await setup.calls.sorted() == ["account", "limits"])

        await setup.client.setAccount(.failure(.unsupportedCLI))
        await setup.store.reloadAccount()
        #expect(setup.store.account == nil)
        #expect(setup.vault.phase == .ready)
        await setup.client.setAccount(.success(ProjectFixtures.account))
        await setup.store.loadAccount()
        #expect(setup.store.account == ProjectFixtures.account)
    }

    @Test func theAccountShowsWithThePlansNumbers() async {
        let setup = await Setup()
        await setup.client.hold("limits")
        let loading = Task { await setup.store.loadAccount() }
        await setup.holding("limits")
        while await !setup.calls.contains("account") { await Task.yield() }
        // Time for the account's answer to reach the store. It waits there for the numbers.
        for _ in 0..<100 { await Task.yield() }
        #expect(setup.store.account == nil)
        #expect(setup.store.limits == nil)
        await setup.client.release("limits")
        await loading.value
        #expect(setup.store.account == ProjectFixtures.account)
        #expect(setup.store.limits?.projects == .init(used: 1, limit: 3))
    }

    @Test func loadsOrganizationsOnceAndAgainAfterAFailure() async {
        let setup = await Setup()
        await setup.client.setOrganizations(.failure(.timedOut))
        await setup.store.loadOrganizations()
        #expect(setup.store.organizations == .failed(.timedOut))
        await setup.client.setOrganizations(.success([ProjectFixtures.organization]))
        await setup.store.loadOrganizations()
        await setup.store.loadOrganizations()
        #expect(setup.store.organizations == .loaded([ProjectFixtures.organization]))
        #expect(await setup.calls == ["organizations", "organizations"])
    }

    // MARK: Rotation

    private static func rotation(_ status: SecretRotation.Status, due day: Double?, every days: Int? = 30) -> SecretRotation {
        SecretRotation(status: status, ageDays: 1, valueChangedAt: Date(timeIntervalSince1970: 0), rotateEveryDays: days,
                       policySource: days == nil ? nil : .secret, dueAt: day.map { Date(timeIntervalSince1970: $0 * 86_400) })
    }

    @Test func keepsTheProjectsWholeReport() async throws {
        let setup = await Setup()
        await setup.client.setReport(.success(RotationReport(environments: [
            "production": [SecretID(key: "SOON_2"): Self.rotation(.dueSoon, due: 9), SecretID(key: "LATE_1"): Self.rotation(.overdue, due: 5),
                           SecretID(key: "FINE"): Self.rotation(.ok, due: 90)],
            "dev": [SecretID(folder: "Web\napp", key: "LATE_9"): Self.rotation(.overdue, due: 1),
                    SecretID(key: "SOON_1"): Self.rotation(.dueSoon, due: 8), SecretID(key: "NONE"): Self.rotation(.noPolicy, due: nil, every: nil)],
            "gone": [SecretID(key: "LOST"): Self.rotation(.overdue, due: 0)],
        ])))
        await setup.store.loadRotation(ofProject: "prj_1")
        #expect(setup.store.rotations.isEmpty)
        await setup.store.loadProjects()
        await setup.store.loadRotation(ofProject: "prj_1")
        await setup.store.loadRotation(ofProject: "prj_1")
        #expect(await setup.calls == ["projects", "report prj_1"])
        var rotation = try #require(setup.store.rotations["prj_1"])
        #expect(rotation.state == .ready)
        #expect(rotation.due.map(\.key.exact) == ["LATE_9", "LATE_1", "SOON_1", "SOON_2"])
        #expect(rotation.hasPolicies)
        #expect(rotation.due[0].ref == SecretRef(environmentID: "env_2", folder: "Web\napp", key: "LATE_9"))
        #expect(rotation.due[0].folder?.display == "Web app")
        #expect(rotation.due[0].environment.display == "dev")

        // A new name doesn't lose the environment's part, and a new environment finds its own.
        await setup.client.setTree(.success(ProjectTree(projects: [ProjectFixtures.project(environments: [
            ProjectFixtures.environment("env_2", "development"), ProjectFixtures.environment("env_3", "gone"),
        ])])))
        await setup.store.reloadProjects()
        rotation = try #require(setup.store.rotations["prj_1"])
        #expect(rotation.due.map(\.key.exact) == ["LOST", "LATE_9", "SOON_1"])
        #expect(rotation.due[1].environment.exact == "development")

        await setup.client.setTree(.success(ProjectTree(projects: [])))
        await setup.store.reloadProjects()
        #expect(setup.store.rotations.isEmpty)
    }

    @Test func aReportFromAfterARenameFindsItsEnvironment() async {
        let setup = await Setup().opened()
        await setup.client.hold("report")
        await setup.client.setReport(.success(ProjectFixtures.report(["API_KEY"], in: "live")))
        let loading = Task { await setup.store.reloadRotation(ofProject: "prj_1") }
        await setup.holding("report")
        await setup.client.setTree(.success(ProjectTree(projects: [ProjectFixtures.project(environments: [ProjectFixtures.environment("env_1", "live")])])))
        await setup.store.reloadProjects()
        await setup.client.release("report")
        await loading.value
        #expect(setup.store.rotations["prj_1"]?.due.map(\.ref) == [api])
        #expect(setup.store.contents["env_1"]?.secrets.map(\.rotation) == [ProjectFixtures.rotation])
    }

    @Test func policiesAreKnownFromTheProjectOrTheReport() async {
        let policy = ProjectEnvironment(id: "env_1", name: ListedName("production"), rotateEveryDays: 90)
        for (environment, rotation, expected) in [
            (ProjectFixtures.environment(), Self.rotation(.noPolicy, due: nil, every: nil), false),
            (ProjectFixtures.environment(), Self.rotation(.ok, due: 90), true),
            (policy, Self.rotation(.noPolicy, due: nil, every: nil), true),
        ] {
            let setup = await Setup(client: MockProjectClient(projects: [ProjectFixtures.project(environments: [environment])]))
            await setup.client.setReport(.success(RotationReport(environments: ["production": [SecretID(key: "K"): rotation]])))
            await setup.store.loadProjects()
            await setup.store.loadRotation(ofProject: "prj_1")
            #expect(setup.store.rotations["prj_1"]?.hasPolicies == expected)
            #expect(setup.store.rotations["prj_1"]?.due.isEmpty == true)
        }
    }

    @Test func environmentsShareTheProjectsReport() async {
        let setup = await Setup().opened()
        await setup.store.loadSecrets(in: "env_2")
        #expect(await setup.calls == ["secrets dev"])
        #expect(setup.store.contents["env_2"]?.rotationState == .ready)
        #expect(setup.store.contents["env_2"]?.isRefreshing == false)

        await setup.client.setReport(.failure(.timedOut))
        await setup.store.reloadSecrets(in: "env_2")
        for id in ["env_1", "env_2"] {
            #expect(setup.store.contents[id]?.state == .ready)
            #expect(setup.store.contents[id]?.rotationState == .failed(.timedOut))
            #expect(setup.store.contents[id]?.secrets.map(\.rotation) == [nil])
        }
        #expect(setup.store.rotations["prj_1"]?.state == .failed(.timedOut))
        await setup.client.setReport(.success(ProjectFixtures.report(["API_KEY"])))
        await setup.store.loadRotation(ofProject: "prj_1")
        #expect(setup.store.contents["env_1"]?.secrets.map(\.rotation) == [ProjectFixtures.rotation])
    }

    // MARK: Undo and unarchive

    @Test func aDeletedSecretComesBackInOneChange() async throws {
        let setup = await Setup().opened()
        #expect(try await setup.store.restoreDeletedSecret(other) == 2)
        #expect(await Array(setup.calls.prefix(2)) == ["history OTHER", "restore OTHER 2"])
        #expect(await setup.calls.count == 4)

        await setup.client.resetCalls()
        await setup.client.setVersions(.success(SecretHistory(isDeleted: true, retentionLimit: 10, versions: [])))
        await #expect(throws: VaultError.notFound(.version, detail: "OTHER has no version left to restore.")) {
            try await setup.store.restoreDeletedSecret(other)
        }
        #expect(await !setup.calls.contains { $0.hasPrefix("restore") })
        #expect(!setup.store.isChanging)
    }

    @Test func aPriceForUnarchivingCountsForThatProjectOnly() async throws {
        let setup = await Setup().opened()
        let needed = VaultError.paymentConfirmationNeeded(price: "$2")
        await setup.client.setChangeError(needed)
        await #expect(throws: needed) { try await setup.store.unarchiveProject("prj_1") }
        await setup.client.setChangeError(nil)
        await setup.client.resetCalls()
        try await setup.store.unarchiveProject("prj_1", confirmedPrice: "$2")
        #expect(await setup.calls == ["unarchive project prj_1 confirmed", "project prj_1"])

        await setup.client.setChangeError(needed)
        await #expect(throws: needed) { try await setup.store.unarchiveProject("prj_1") }
        await setup.client.setChangeError(nil)
        await setup.client.resetCalls()
        try await setup.store.createProject(named: "prj_1", confirmedPrice: "$2")
        #expect(await setup.calls.first == "create project prj_1")
    }

    // MARK: The session

    nonisolated static let sessionErrors: [(VaultError, VaultStore.Phase)] = [
        (.signedOut(detail: "x"), .failed(.signedOut(detail: "x"))),
        (.passwordIncorrect(detail: nil), .failed(.passwordIncorrect(detail: nil))),
        (.untrustedExecutable(.changedSinceTrusted), .needsSetup(.untrustedExecutable(.changedSinceTrusted))),
        (.notConfigured, .needsSetup(.notConfigured)),
    ]

    @Test(arguments: ["projects", "secrets", "report", "history", "account", "organizations", "delete", "value"], sessionErrors.indices)
    func aSessionErrorOfAnyCallClosesEverything(_ call: String, _ index: Int) async {
        let (error, phase) = Self.sessionErrors[index]
        let setup = await Setup().opened()
        let (store, client) = (setup.store, setup.client)
        await store.loadHistory(of: api)
        await store.values.show(api)
        let locks = setup.vault.lockCount
        switch call {
        case "projects":
            await client.setTree(.failure(error))
            await store.reloadProjects()
        case "secrets":
            await client.setSecrets(.failure(error))
            await store.reloadSecrets(in: "env_1")
        case "report":
            await client.setReport(.failure(error))
            await store.reloadSecrets(in: "env_1")
        case "history":
            await client.setVersions(.failure(error))
            await store.loadHistory(of: api)
        case "account":
            await client.setAccount(.failure(error))
            await store.loadAccount()
        case "organizations":
            await client.setOrganizations(.failure(error))
            await store.loadOrganizations()
        case "delete":
            await client.setChangeError(error)
            await #expect(throws: error) { try await store.deleteSecret(api) }
        default:
            await client.setValue(.failure(error))
            await store.values.show(other)
        }
        #expect(setup.vault.phase == phase)
        #expect(setup.vault.isUnlocked)
        #expect(setup.vault.lockCount == locks + 1)
        #expect(store.state == .idle)
        #expect(store.projects.isEmpty && store.contents.isEmpty && store.rotations.isEmpty)
        #expect(store.history == nil)
        #expect(store.account == nil)
        #expect(store.organizations == .idle)
        #expect(store.values.state == .hidden)
        #expect(!store.isChanging && !store.isRefreshing)

        await setup.vault.reload()
        #expect(setup.vault.phase == .ready)
    }

    @Test func aClientThatIsGoneEndsTheSession() async {
        let items = MockVaultClient()
        let vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        let store = ProjectStore(vault: vault, makeClient: { nil }, authenticator: MockAuthenticator(), clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        #expect(vault.phase == .needsSetup(.notConfigured))
        #expect(store.state == .idle)
    }

    @Test func aLateSessionErrorDoesNotCloseTheNextSession() async {
        let setup = await Setup().opened()
        await setup.client.setTree(.failure(.signedOut(detail: nil)))
        await setup.client.hold("projects")
        let late = Task { await setup.store.reloadProjects() }
        await setup.holding("projects")
        setup.vault.lock()
        await setup.vault.unlock()
        await setup.client.release("projects")
        await late.value
        #expect(setup.vault.phase == .ready)
        #expect(setup.store.state == .idle)
    }

    @Test func aFailedVaultReloadClearsTheProjectsOnlyForTheSession() async {
        let clock = TestClock()
        let items = MockVaultClient(items: [Fixtures.item("1", "One")])
        let vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false }, now: { clock.now })
        let client = MockProjectClient()
        let store = ProjectStore(vault: vault, makeClient: { client }, authenticator: MockAuthenticator(), clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        await items.setListError(.timedOut)
        await vault.reload()
        #expect(vault.phase == .failed(.timedOut))
        #expect(vault.lockCount == 0)
        #expect(store.projects.count == 1)
        await items.setListError(.cliLocked(detail: nil))
        await vault.reload()
        #expect(vault.phase == .failed(.cliLocked(detail: nil)))
        #expect(vault.isUnlocked)
        #expect(vault.lockCount == 1)
        #expect(!vault.isRefreshing)
        #expect(store.state == .idle)
    }

    // MARK: Lock

    private static let lockPaths: [(String, @MainActor (Setup) -> Void)] = [
        ("manual", { $0.vault.lock() }),
        ("idle", { setup in
            setup.clock.advance(20)
            setup.vault.autoLockIfIdle(timeout: 10)
        }),
        ("configuration", { $0.vault.configurationDidChange() }),
    ]

    @Test(arguments: 0..<3)
    func everyLockClearsEverything(_ index: Int) async {
        let setup = await Setup().opened()
        await setup.store.loadHistory(of: api)
        await setup.store.values.copy(api)
        await setup.store.values.show(api)
        guard case .shown = setup.store.values.state else {
            Issue.record("the value isn't shown")
            return
        }
        #expect(setup.timer.pending == 2)

        Self.lockPaths[index].1(setup)
        #expect(!setup.vault.isUnlocked)
        #expect(setup.store.state == .idle)
        #expect(setup.store.projects.isEmpty)
        #expect(setup.store.contents.isEmpty)
        #expect(setup.store.history == nil)
        #expect(setup.store.rotations.isEmpty)
        #expect(setup.store.values.state == .hidden)
        #expect(setup.timer.pending == 0)
        #expect(setup.clipboard.clears == 1)
    }

    @Test(arguments: ["projects", "secrets", "report", "history", "delete", "account", "organizations"])
    func lateResultsAreDropped(_ call: String) async {
        let setup = await Setup().opened()
        await setup.client.hold(call)
        let store = setup.store
        let work = Task {
            switch call {
            case "projects": await store.reloadProjects()
            case "history": await store.loadHistory(of: api)
            case "delete": try? await store.deleteSecret(api)
            case "account": await store.loadAccount()
            case "organizations": await store.loadOrganizations()
            default: await store.reloadSecrets(in: "env_1")
            }
        }
        await setup.holding(call)
        setup.vault.lock()
        await setup.client.release(call)
        await work.value
        #expect(store.state == .idle)
        #expect(!store.isRefreshing)
        #expect(store.projects.isEmpty)
        #expect(store.contents.isEmpty)
        #expect(store.history == nil)
        #expect(store.rotations.isEmpty)
        #expect(store.account == nil)
        #expect(store.organizations == .idle)
        #expect(!store.isChanging)
    }

    @Test func aLockForgetsTheQuotedPrice() async throws {
        let setup = await Setup().opened()
        await setup.client.setChangeError(.paymentConfirmationNeeded(price: "$2"))
        _ = try? await setup.store.createProject(named: "Shop")
        setup.vault.lock()
        await setup.vault.unlock()
        await setup.store.loadProjects()
        await setup.client.setChangeError(nil)
        try await setup.store.createProject(named: "Shop", confirmedPrice: "$2")
        #expect(await setup.calls.contains("create project Shop"))
        #expect(await !setup.calls.contains("create project Shop confirmed"))
    }
}

@MainActor
@Suite("Showing and copying values")
struct SecretRevealerTests {
    private typealias Request = SecretRevealer.Request

    private let secret = RevealedSecret(value: SecretValue("synthetic-value"))

    @Test func showAuthenticatesLoadsAndHidesAfterThirtySeconds() async {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt).opened()
        let values = setup.store.values
        #expect(values.state == .hidden)

        await setup.client.hold("value")
        let showing = Task { await values.show(api) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        #expect(values.state == .authenticating(.show(api)))
        #expect(await setup.calls.isEmpty)

        // Asking again for the same value doesn't open a second prompt.
        await values.show(api)
        #expect(await prompt.openPrompts == 1)

        await prompt.answer()
        await setup.holding("value")
        #expect(values.state == .loading(.show(api)))
        await setup.client.release("value")
        await showing.value
        #expect(values.state == .shown(.value(api, secret), until: setup.clock.now.addingTimeInterval(30)))
        #expect(await prompt.reasons == ["show the value of API_KEY"])
        #expect(await setup.calls == ["value /API_KEY"])

        setup.timer.advance(29)
        #expect(values.state != .hidden)
        setup.timer.advance(1)
        #expect(values.state == .hidden)
        #expect(setup.timer.pending == 0)
        #expect(setup.clipboard.written.isEmpty)
    }

    @Test func everyShowAuthenticatesAgain() async {
        let auth = MockAuthenticator()
        let setup = await Setup(authenticator: auth).opened()
        await setup.store.values.show(api)
        await setup.store.values.show(api)
        #expect(auth.calls == 2)
        await setup.store.values.show(other)
        #expect(auth.calls == 3)
        #expect(setup.store.values.state == .shown(.value(other, secret), until: setup.clock.now.addingTimeInterval(30)))
        #expect(setup.timer.pending == 1)
    }

    @Test(arguments: [VaultError.authenticationCancelled, .authenticationFailed, .authenticationUnavailable])
    func refusedAuthenticationLoadsNothing(_ error: VaultError) async {
        let setup = await Setup(authenticator: MockAuthenticator(error: error)).opened()
        let values = setup.store.values
        await values.show(api)
        #expect(values.state == .failed(.show(api), error))
        #expect(await values.copy(api) == false)
        #expect(values.state == .failed(.copy(api), error))
        await values.showVersion(1, of: api)
        #expect(values.state == .failed(.showVersion(1, of: api), error))
        #expect(await setup.calls.isEmpty)
        #expect(setup.clipboard.written.isEmpty)
        values.hide()
        #expect(values.state == .hidden)
    }

    @Test func aFailedLoadSaysWhy() async {
        let setup = await Setup().opened()
        await setup.client.setValue(.failure(.protectedEnvironment(detail: nil)))
        await setup.store.values.show(api)
        #expect(setup.store.values.state == .failed(.show(api), .protectedEnvironment(detail: nil)))
        #expect(setup.timer.pending == 0)
    }

    @Test func aMissingEnvironmentNeverPrompts() async {
        let auth = MockAuthenticator()
        let setup = await Setup(authenticator: auth).opened()
        let gone = SecretRef(environmentID: "env_9", key: "K")
        await setup.store.values.show(gone)
        #expect(setup.store.values.state == .failed(.show(gone), .notFound(.environment, detail: nil)))
        #expect(auth.calls == 0)
    }

    @Test func copyOfTheShownValueNeedsNoSecondPrompt() async {
        let auth = MockAuthenticator()
        let setup = await Setup(authenticator: auth).opened()
        await setup.store.values.show(api)
        let shown = setup.store.values.state
        #expect(await setup.store.values.copy(api))
        #expect(auth.calls == 1)
        #expect(await setup.calls == ["value /API_KEY"])
        #expect(setup.store.values.state == shown)
        #expect(setup.clipboard.written == [secret.value])
    }

    @Test func copyWithoutAShownValueAuthenticatesAndDoesNotShow() async {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt).opened()
        let values = setup.store.values
        let copying = Task { await values.copy(api) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        #expect(values.state == .authenticating(.copy(api)))
        // Another selection doesn't take back a copy that was asked for.
        values.hide()
        await prompt.answer()
        #expect(await copying.value)
        #expect(await prompt.reasons == ["copy the value of API_KEY"])
        #expect(values.state == .hidden)
        #expect(setup.clipboard.written == [secret.value])
    }

    @Test func copyOfAnotherValueHidesTheShownOne() async {
        let auth = MockAuthenticator()
        let setup = await Setup(authenticator: auth).opened()
        await setup.store.values.show(api)
        #expect(await setup.store.values.copy(other))
        #expect(auth.calls == 2)
        #expect(setup.store.values.state == .hidden)
    }

    @Test func theClipboardIsClearedOnceThirtySecondsAfterTheLastCopy() async {
        let setup = await Setup().opened()
        await setup.store.values.copy(api)
        setup.timer.advance(20)
        await setup.store.values.copy(api)
        setup.timer.advance(20)
        #expect(setup.clipboard.clears == 0)
        setup.timer.advance(10)
        #expect(setup.clipboard.clears == 1)
        setup.vault.lock()
        #expect(setup.clipboard.clears == 1)
    }

    @Test func hidingKeepsTheClipboardTimer() async {
        let setup = await Setup().opened()
        await setup.store.values.show(api)
        await setup.store.values.copy(api)
        setup.store.values.hide()
        #expect(setup.store.values.state == .hidden)
        #expect(setup.timer.pending == 1)
        setup.timer.advance(30)
        #expect(setup.clipboard.clears == 1)
    }

    @Test func oneVersionIsShownPerPrompt() async {
        let prompts = HeldAuthenticator()
        let setup = await Setup(authenticator: prompts).opened()
        let values = setup.store.values
        func answering(_ work: @escaping @MainActor () async -> Void) async {
            let task = Task { await work() }
            while await prompts.openPrompts == 0 { await Task.yield() }
            await prompts.answer()
            await task.value
        }
        let until = setup.clock.now.addingTimeInterval(30)
        await answering { await values.showVersion(1, of: api) }
        #expect(values.state == .shown(.version(1, of: api, SecretValue("synthetic-old")), until: until))
        #expect(await values.copyVersion(1, of: api))
        #expect(setup.clipboard.written == [SecretValue("synthetic-old")])
        #expect(await setup.calls == ["reveal API_KEY 1"])

        // Another version isn't in memory, so it asks again and hides this one.
        await answering { await values.copyVersion(2, of: api) }
        #expect(values.state == .hidden)
        #expect(setup.clipboard.written.last == SecretValue("synthetic-new"))
        await answering { await values.copyVersion(9, of: api) }
        #expect(values.state == .failed(.copyVersion(9, of: api), .notFound(.version, detail: nil)))
        #expect(setup.clipboard.written.count == 2)
        #expect(await prompts.reasons == ["show version 1 of API_KEY", "copy version 2 of API_KEY", "copy version 9 of API_KEY"])
    }

    @Test func thePromptNamesTheKeySafely() {
        func reason(_ key: String) -> String { Request.show(SecretRef(environmentID: "e", key: key)).authenticationReason() }
        #expect(reason("A\u{202E}B\nC") == "show the value of A B C")
        #expect(reason(String(repeating: "a", count: 64)) == "show the value of " + String(repeating: "a", count: 64))
        let cut = String(repeating: "a", count: 32) + "…" + String(repeating: "b", count: 31)
        #expect(reason(String(repeating: "a", count: 50) + String(repeating: "b", count: 50)) == "show the value of " + cut)
    }

    @Test func copiesALineForAnEnvFile() async {
        let setup = await Setup().opened()
        await setup.client.setValue(.success(RevealedSecret(value: SecretValue("two words"))))
        #expect(await setup.store.values.copy(api, as: .envLine))
        #expect(setup.store.values.state == .hidden)
        await setup.store.values.show(api)
        #expect(await setup.store.values.copy(api, as: .envLine))
        #expect(await setup.store.values.copy(api))
        #expect(setup.clipboard.written.map { $0.reveal() } == ["API_KEY=\"two words\"", "API_KEY=\"two words\"", "two words"])
    }

    @Test func whatCannotBeReadNeverPrompts() async {
        let auth = MockAuthenticator()
        let locked = ProjectEnvironment(id: "env_3", name: ListedName("live"), isProtected: true)
        let old = Project(id: "prj_2", name: ListedName("Old"), isArchived: true, environments: [ProjectFixtures.environment("env_4", "x")])
        let setup = await Setup(client: MockProjectClient(projects: [ProjectFixtures.project(environments: [locked]), old]),
                                authenticator: auth)
        await setup.store.loadProjects()
        let protected = SecretRef(environmentID: "env_3", key: "K")
        let values = setup.store.values
        await values.show(protected)
        #expect(values.state == .failed(.show(protected), .protectedEnvironment(detail: nil)))
        #expect(await values.copy(protected) == false)
        await values.showVersion(1, of: protected)
        #expect(values.state == .failed(.showVersion(1, of: protected), .protectedEnvironment(detail: nil)))
        let archived = SecretRef(environmentID: "env_4", key: "K")
        await values.show(archived)
        #expect(values.state == .failed(.show(archived), .readOnly(detail: "Secrets can't be read while their project is archived.")))
        #expect(auth.calls == 0)
        #expect(await setup.calls == ["projects"])
    }

    @Test func aNewRequestReplacesTheOneThatWaits() async {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt).opened()
        let values = setup.store.values
        let first = Task { await values.show(api) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        let second = Task { await values.show(other) }
        while await prompt.openPrompts == 1 { await Task.yield() }
        // The first prompt's answer doesn't open the second value.
        await prompt.answer()
        await first.value
        #expect(values.state == .authenticating(.show(other)))
        #expect(await setup.calls.isEmpty)
        await prompt.answer()
        await second.value
        #expect(values.state == .shown(.value(other, secret), until: setup.clock.now.addingTimeInterval(30)))
    }

    @Test(arguments: [false, true])
    func lockWhileAuthenticating(_ copies: Bool) async {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt).opened()
        let values = setup.store.values
        let work = Task { if copies { await values.copy(api) } else { await values.show(api) } }
        while await prompt.openPrompts == 0 { await Task.yield() }
        setup.vault.lock()
        #expect(values.state == .hidden)
        await prompt.answer()
        await work.value
        #expect(values.state == .hidden)
        #expect(await setup.calls.isEmpty)
        #expect(setup.clipboard.written.isEmpty)
    }

    @Test(arguments: [false, true])
    func lockWhileLoading(_ copies: Bool) async {
        let setup = await Setup().opened()
        let values = setup.store.values
        await setup.client.hold("value")
        let work = Task { if copies { await values.copy(api) } else { await values.show(api) } }
        await setup.holding("value")
        setup.vault.lock()
        await setup.client.release("value")
        await work.value
        #expect(values.state == .hidden)
        #expect(setup.clipboard.written.isEmpty)
        #expect(setup.timer.pending == 0)
    }

    @Test func hideWhileLoadingDropsTheValue() async {
        let setup = await Setup().opened()
        await setup.client.hold("value")
        let showing = Task { await setup.store.values.show(api) }
        await setup.holding("value")
        setup.store.values.hide()
        await setup.client.release("value")
        await showing.value
        #expect(setup.store.values.state == .hidden)
    }

    @Test func changesAndVanishedSecretsHideTheValue() async throws {
        let setup = await Setup().opened()
        await setup.store.values.show(api)
        try await setup.store.renameProject("prj_1", to: "Store")
        #expect(setup.store.values.state == .hidden)

        await setup.store.values.show(api)
        await setup.store.reloadSecrets(in: "env_1")
        #expect(setup.store.values.state != .hidden)
        await setup.client.setSecrets(.success(SecretList(secrets: [])))
        await setup.store.reloadSecrets(in: "env_1")
        #expect(setup.store.values.state == .hidden)
    }

    @Test func theLiveTimerRunsAndCancels() async {
        var fired: [String] = []
        let cancel = DelayTimer.live.start(0.01) { fired.append("cancelled") }
        cancel()
        await withCheckedContinuation { continuation in
            _ = DelayTimer.live.start(0.02) {
                fired.append("ran")
                continuation.resume()
            }
        }
        #expect(fired == ["ran"])
    }
}
