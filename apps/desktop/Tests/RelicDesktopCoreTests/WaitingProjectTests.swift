import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Projects that wait for access")
struct WaitingProjectTests {
    // MARK: Decoding

    private static func row(_ id: String, _ name: String = "Billing", role: String? = "null") -> String {
        let role = role.map { #","role":\#($0)"# } ?? ""
        return #"{"id":"\#(id)","name":"\#(name)","organizationAccess":"viewer","memberCount":2\#(role)}"#
    }

    private static func answer(_ rows: [String], organization: String = "org_1") -> Data {
        let rows = rows.joined(separator: ",")
        return Data(#"{"organization":{"id":"\#(organization)","name":"Acme"},"projects":[\#(rows)]}"#.utf8)
    }

    private func decode(_ rows: [String], organization: String = "org_1") throws -> [WaitingProject] {
        try WaitingProjectDecoder.decode(Self.answer(rows, organization: organization), expecting: "org_1")
    }

    @Test func keepsOnlyTheProjectsWithoutARole() throws {
        #expect(try decode([Self.row("a"), Self.row("b", role: #""owner""#), Self.row("c", #"B\n\u202eC"#)])
            == [ProjectFixtures.waitingProject("a"), ProjectFixtures.waitingProject("c", "B  C")])
        #expect(try decode([]).isEmpty)
        #expect(try decode([Self.row("b", role: #""viewer""#)]).isEmpty)
    }

    @Test func leavesOutWhatItCannotRead() throws {
        let odd = [Self.row("a", role: nil), Self.row("b", role: "1"), Self.row("a b"), Self.row(""), "3",
                   #"{"id":"c","role":null}"#]
        #expect(try decode(odd + [Self.row("d"), Self.row("d", "Again")]) == [ProjectFixtures.waitingProject("d")])
        #expect(try decode(odd + [Self.row("d", role: #""owner""#)]).isEmpty)
        for row in odd {
            #expect(throws: VaultListDecodingError.malformed) { try decode([row]) }
        }
    }

    @Test func refusesAnotherAnswer() {
        #expect(throws: VaultListDecodingError.self) { try decode([Self.row("a")], organization: "org_2") }
        // Swift's `==` calls the Kelvin sign and "K" equal.
        #expect(throws: VaultListDecodingError.self) {
            try WaitingProjectDecoder.decode(Self.answer([], organization: "\u{212A}"), expecting: "K")
        }
        #expect(throws: VaultListDecodingError.tooManyItems) { try decode((0...2_000).map { Self.row("p\($0)") }) }
        #expect(throws: VaultListDecodingError.malformed) {
            try WaitingProjectDecoder.decode(Data("[]".utf8), expecting: "org_1")
        }
        #expect(throws: VaultListDecodingError.tooLarge) {
            try WaitingProjectDecoder.decode(Data(repeating: 0x20, count: 1024 * 1024 + 1), expecting: "org_1")
        }
    }

    // MARK: Asking the CLI

    private func client(_ runner: any CommandRunning, limits: RelicCLIClient.Limits = .init()) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner,
                       environment: { _ in [:] }, limits: limits, support: CLIOptionSupport(), sessionSupport: SessionSupport())
    }

    private static func organizations(_ count: Int) -> CommandResult {
        let rows = (0..<count).map { #"{"id":"org_\#($0)","name":"Acme","slug":"a","role":"admin"}"# }
        return CommandResult(status: 0, stdout: Data(#"{"organizations":[\#(rows.joined(separator: ","))]}"#.utf8))
    }

    /// Every organization has one project that waits. `refusals` are the messages of the others.
    private static func respond(_ request: CommandRequest, organizations count: Int,
                                refusals: [String: String] = [:]) -> CommandResult {
        guard request.arguments.first == "org", request.arguments[1] == "projects" else { return organizations(count) }
        let id = String(request.arguments[3].dropFirst("--org=".count))
        if let message = refusals[id] {
            return CommandResult(status: 1, stdout: ProjectFixtures.error("invalid_option", message))
        }
        return CommandResult(status: 0, stdout: answer([row("prj_\(id)")], organization: id))
    }

    @Test func theWholeLookupHasTenSeconds() async throws {
        var limits = RelicCLIClient.Limits()
        #expect(limits.waitingProjectsTimeout == 10)
        #expect(limits.waitingProjectsTimeout < limits.timeout(requests: 1))

        // Hours in place of seconds, so that the time a slow machine takes changes nothing.
        limits.waitingProjectsTimeout = 10 * 3600
        limits.requestTimeout = 30 * 3600
        let runner = MockRunner { Self.respond($0, organizations: 2) }
        let found = try await client(runner, limits: limits).waitingProjects()
        #expect(Set(found.map(\.id)) == ["prj_org_0", "prj_org_1"])
        #expect(runner.requests.first?.arguments == ["org", "list", "--json"])
        #expect(Set(runner.requests.dropFirst().map(\.arguments))
            == [["org", "projects", "--json", "--org=org_0"], ["org", "projects", "--json", "--org=org_1"]])
        // Each command gets what is left of the ten hours.
        #expect(runner.requests.allSatisfy {
            $0.timeout > 5 * 3600 && $0.timeout <= 10 * 3600 && $0.standardInput == nil
        })
        #expect(runner.requests.last?.stdoutLimit == 1024 * 1024)

        // And no more than its own time.
        limits.overheadTimeout = 1
        limits.requestTimeout = 3
        let quick = MockRunner { Self.respond($0, organizations: 1) }
        _ = try await client(quick, limits: limits).waitingProjects()
        #expect(quick.requests.map(\.timeout) == [4, 7])
    }

    @Test func aLookupOutOfTimeStartsNoCommand() async {
        var limits = RelicCLIClient.Limits()
        limits.waitingProjectsTimeout = 0
        let none = MockRunner { Self.respond($0, organizations: 1) }
        await #expect(throws: VaultError.timedOut) { try await client(none, limits: limits).waitingProjects() }
        #expect(none.requests.isEmpty)

        // The list used up the time.
        limits.waitingProjectsTimeout = 0.05
        let late = MockRunner { request in
            Thread.sleep(forTimeInterval: 0.1)
            return Self.respond(request, organizations: 1)
        }
        await #expect(throws: VaultError.timedOut) { try await client(late, limits: limits).waitingProjects() }
        #expect(late.requests.map(\.arguments) == [["org", "list", "--json"]])
    }

    @Test func thePersonsOwnListKeepsItsTime() async throws {
        let runner = MockRunner { Self.respond($0, organizations: 1) }
        _ = try await client(runner).listOrganizations()
        #expect(runner.requests.map(\.timeout) == [45])
    }

    @Test func asksNobodyWithoutAnOrganization() async throws {
        let runner = MockRunner { Self.respond($0, organizations: 0) }
        #expect(try await client(runner).waitingProjects().isEmpty)
        #expect(runner.requests.count == 1)
    }

    /// Counts the commands that run at the same time.
    private actor CountingRunner: CommandRunning {
        private var running = 0
        private(set) var most = 0
        private(set) var asked: [String] = []

        func run(_ request: CommandRequest) async throws -> CommandResult {
            running += 1
            most = max(most, running)
            if request.arguments.count == 4 { asked.append(request.arguments[3]) }
            for _ in 0..<20 { await Task.yield() }
            running -= 1
            return WaitingProjectTests.respond(request, organizations: 20)
        }

        func run(_ request: CommandRequest,
                 lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
            try await run(request)
        }
    }

    @Test func asksSixteenOrganizationsFourAtATime() async throws {
        let runner = CountingRunner()
        let found = try await client(runner).waitingProjects()
        #expect(found.count == 16)
        #expect(await Set(runner.asked) == Set((0..<16).map { "--org=org_\($0)" }))
        #expect(await runner.asked.count == 16)
        let most = await runner.most
        #expect((2...4).contains(most))
    }

    @Test func skipsAnOrganizationThatWasLeft() async throws {
        for message in [#"Organization "org_1" not found. Available: Acme (acme)."#,
                        "You're not a member of any organization."] {
            let runner = MockRunner { Self.respond($0, organizations: 3, refusals: ["org_1": message]) }
            #expect(try await Set(client(runner).waitingProjects().map(\.id)) == ["prj_org_0", "prj_org_2"])
        }
    }

    @Test func anyOtherFailureIsThrown() async {
        for message in ["You're in more than one organization. Pass --org with one of: Acme (acme).",
                        #"Organization "org_2" not found. Available: Acme (acme)."#, "Something else."] {
            let runner = MockRunner { Self.respond($0, organizations: 3, refusals: ["org_1": message]) }
            await #expect(throws: VaultError.self) { try await client(runner).waitingProjects() }
        }
        let other = MockRunner { request in
            if request.arguments[1] == "list" { return Self.organizations(1) }
            return CommandResult(status: 0, stdout: Self.answer([], organization: "x"))
        }
        await #expect(throws: VaultError.invalidOutput) { try await client(other).waitingProjects() }
        let slow = MockRunner { request in
            if request.arguments[1] == "list" { return Self.organizations(1) }
            throw CommandRunnerError.timedOut
        }
        await #expect(throws: VaultError.timedOut) { try await client(slow).waitingProjects() }
    }

    // MARK: The store

    @MainActor
    private struct Setup {
        let client: MockProjectClient
        let vault: VaultStore
        let store: ProjectStore

        init(waiting: [WaitingProject] = [ProjectFixtures.waitingProject()]) async {
            let client = MockProjectClient(), items = MockVaultClient()
            self.client = client
            vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(),
                               requiresAuthentication: { false })
            store = ProjectStore(vault: vault, makeClient: { client }, authenticator: MockAuthenticator(),
                                 clipboard: MockClipboard())
            await client.setWaitingProjects(.success(waiting))
            await vault.unlock()
        }

        func holding(_ call: String) async {
            while await !client.isHolding(call) { await Task.yield() }
        }
    }

    @MainActor @Test(arguments: [("lookup", "projects"), ("projects", "lookup")])
    func bothArriveInOneTurn(_ late: String, _ early: String) async {
        let setup = await Setup()
        await setup.client.hold(late)
        await setup.client.hold(early)
        let loading = Task { await setup.store.loadProjects() }
        // Both run at the same time.
        await setup.holding(late)
        await setup.holding(early)
        await setup.client.release(early)
        for _ in 0..<100 { await Task.yield() }
        #expect(setup.store.state == .loading)
        #expect(setup.store.projects.isEmpty)
        #expect(setup.store.waitingProjects.isEmpty)
        await setup.client.release(late)
        await loading.value
        #expect(setup.store.state == .ready)
        #expect(setup.store.projects.map(\.id) == ["prj_1"])
        #expect(setup.store.waitingProjects == [ProjectFixtures.waitingProject()])
    }

    @MainActor @Test func aFailedLookupLeavesTheProjects() async {
        let setup = await Setup()
        for error in [VaultError.timedOut, .signedOut(detail: nil), .invalidOutput] {
            await setup.client.setWaitingProjects(.failure(error))
            await setup.store.reloadProjects()
            #expect(setup.store.state == .ready)
            #expect(setup.store.projects.map(\.id) == ["prj_1"])
            #expect(setup.store.waitingProjects.isEmpty)
            #expect(setup.vault.phase == .ready)
        }
    }

    @MainActor @Test func aFailedLoadDoesNotWaitForTheLookupAndHasNoRows() async {
        let setup = await Setup()
        await setup.store.loadProjects()
        #expect(setup.store.waitingProjects.count == 1)
        await setup.client.setTree(.failure(.network(detail: nil)))
        await setup.client.hold("lookup")
        await setup.store.reloadProjects()
        #expect(setup.store.state == .failed(.network(detail: nil)))
        #expect(setup.store.waitingProjects.isEmpty)
        await setup.holding("lookup")
        await setup.client.release("lookup")
    }

    @MainActor @Test func aListedProjectDoesNotWait() async {
        let setup = await Setup(waiting: ["prj_1", "prj_2"].map { ProjectFixtures.waitingProject($0) })
        await setup.store.loadProjects()
        #expect(setup.store.projects.map(\.id) == ["prj_1"])
        #expect(setup.store.waitingProjects.map(\.id) == ["prj_2"])
    }

    @MainActor @Test func oneReloadedProjectTakesOnlyItselfOffTheList() async throws {
        // The mock gives a created project this ID.
        let waiting = [ProjectFixtures.waitingProject("prj_new"), ProjectFixtures.waitingProject("prj_2")]
        let setup = await Setup(waiting: waiting)
        await setup.store.loadProjects()
        try await setup.store.renameProject("prj_1", to: "Store")
        #expect(setup.store.waitingProjects == waiting)
        await setup.client.setSingle(.success(ProjectFixtures.project("prj_new")))
        try await setup.store.createProject(named: "Store")
        #expect(setup.store.projects.map(\.id) == ["prj_1", "prj_new"])
        #expect(setup.store.waitingProjects.map(\.id) == ["prj_2"])
        #expect(await setup.client.waitingLookups == 1)
    }

    @MainActor @Test func aNewReloadCancelsTheLookupOfTheOneBefore() async {
        let setup = await Setup()
        await setup.client.hold("lookup")
        let first = Task { await setup.store.reloadProjects() }
        await setup.holding("lookup")
        await setup.store.reloadProjects()
        #expect(setup.store.state == .ready)
        #expect(setup.store.waitingProjects.count == 1)
        await setup.client.release("lookup")
        await first.value
        #expect(await setup.client.cancelledLookups == 1)
        #expect(await setup.client.waitingLookups == 2)
        #expect(setup.store.state == .ready)
        #expect(setup.store.waitingProjects.count == 1)
    }

    @MainActor @Test func aLockClearsThemAndDropsALateAnswer() async {
        let setup = await Setup()
        await setup.store.loadProjects()
        await setup.client.hold("lookup")
        let loading = Task { await setup.store.reloadProjects() }
        await setup.holding("lookup")
        setup.vault.lock()
        #expect(setup.store.waitingProjects.isEmpty)
        await setup.client.release("lookup")
        await loading.value
        #expect(setup.store.waitingProjects.isEmpty)
        #expect(setup.store.projects.isEmpty)
        #expect(setup.store.state == .idle)
    }

    /// The first command holds until the test goes on.
    private actor HeldRunner: CommandRunning {
        private var gate: CheckedContinuation<Void, Never>?
        private(set) var commands = 0
        var isHolding: Bool { gate != nil }

        func release() { gate?.resume(); gate = nil }

        func run(_ request: CommandRequest) async throws -> CommandResult {
            commands += 1
            await withCheckedContinuation { gate = $0 }
            return WaitingProjectTests.organizations(3)
        }

        func run(_ request: CommandRequest,
                 lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
            try await run(request)
        }
    }

    @Test func aCancelledLookupStartsNoOtherCommand() async {
        let runner = HeldRunner(), client = client(runner)
        let lookup = Task { try await client.waitingProjects() }
        while await !runner.isHolding { await Task.yield() }
        lookup.cancel()
        await runner.release()
        await #expect(throws: CancellationError.self) { try await lookup.value }
        #expect(await runner.commands == 1)
    }
}
