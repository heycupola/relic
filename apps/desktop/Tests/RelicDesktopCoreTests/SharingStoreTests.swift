import Foundation
import Testing
@testable import RelicDesktopCore

private let api = SecretRef(environmentID: "env_1", key: "API_KEY")
private let dana = Collaborator(id: "shr_1", email: "dana@example.test", name: "Dana", role: .editor)
private let start = Date(timeIntervalSince1970: 1_700_000_000)

private extension Project {
    static func shop(protected: Bool? = true, inOrganization: Bool = false) -> Project {
        Project(id: "prj_1", name: ListedName("Shop"), organization: inOrganization ? ProjectOrganization(id: "org_1", name: "Acme") : nil,
                environments: [ProjectEnvironment(id: "env_1", name: ListedName("production"), isProtected: protected),
                               ProjectEnvironment(id: "env_2", name: ListedName("dev"))])
    }
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let items = MockVaultClient()
    let clock = TestClock()
    let timer: ManualTimer
    let clipboard = MockClipboard()
    let vault: VaultStore
    let store: ProjectStore

    init(_ project: Project = .shop(), authenticator: any UserAuthenticating = MockAuthenticator()) async {
        let clock = clock, items = items
        let client = MockProjectClient(projects: [project])
        self.client = client
        timer = ManualTimer(clock: clock)
        vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false }, now: { clock.now })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: authenticator, clipboard: clipboard,
                             timer: timer.timer, now: { clock.now })
        await vault.unlock()
        await store.loadProjects()
        await client.resetCalls()
    }

    func holding(_ call: String) async { while await !client.isHolding(call) { await Task.yield() } }
    func allow(_ requests: AccessRequest...) async { await client.setAccess(.success(AccessList(requests: requests))) }
    func people(_ people: Collaborator...) async { await client.setPeople(.success(CollaboratorList(collaborators: people))) }
    var calls: [String] { get async { await client.calls } }
}

@MainActor
@Suite("People, access and service accounts")
struct SharingStoreTests {
    // MARK: The question

    nonisolated static let guardedActions: [(reason: String, call: String, run: @MainActor @Sendable (ProjectStore) async throws -> Void)] = [
        ("add noor@example.test to Shop", "add noor@example.test none prj_1", {
            try await $0.addCollaborator($0.reviewCollaborator("noor@example.test", in: "prj_1"))
        }),
        ("give bob@example.test access to Shop", "give bob@example.test prj_1 org_1", { try await $0.giveAccess(to: "bob@example.test", in: "prj_1") }),
        ("override the protection of production in Shop", "override API_KEY 30m", {
            _ = try await $0.overrideProtection(AccessAsk(secret: api, duration: .m30, reason: "x"))
        }),
        ("remove protection from production in Shop", "unprotect production", { try await $0.setProtection(false, of: "env_1") }),
        ("create a service account for Shop", "create account ci", {
            _ = try await $0.createServiceAccount(NewServiceAccount(name: "ci", expiresInDays: nil), in: "prj_1")
        }),
        ("export the values of production in Shop", "export env_1 dotenv /tmp/production.env 1", {
            _ = try await $0.exportSecrets(of: "env_1", as: .dotenv, to: "/tmp/production.env")
        }),
        ("share production in Shop with noor@example.test", "share production Noor@example.test consented noor@example.test", {
            try await $0.shareEnvironment($0.reviewEnvironmentShare(of: "env_1", with: "Noor@example.test"))
        }),
        ("send the current values of Production in Shop to alice@example.test", "refresh shr_1 consented", {
            try await $0.refreshShare($0.reviewRefresh(of: "shr_1"))
        }),
    ]

    @Test(arguments: guardedActions.indices)
    func asksBeforeTheCommandEveryTime(_ index: Int) async throws {
        let (reason, call, run) = Self.guardedActions[index]
        let prompt = HeldAuthenticator()
        let setup = await Setup(.shop(inOrganization: true), authenticator: prompt)
        for round in 1...2 {
            await setup.client.resetCalls()
            let task = Task { try await run(setup.store) }
            while await prompt.openPrompts == 0 { await Task.yield() }
            #expect(setup.store.guarded == .authenticating)
            #expect(setup.store.isChanging)
            #expect(await setup.calls.isEmpty)
            await #expect(throws: VaultError.busy) { try await run(setup.store) }
            await setup.client.hold(call)
            await prompt.answer()
            await setup.holding(call)
            #expect(setup.store.guarded == .running)
            await setup.client.release(call)
            try await task.value
            #expect(setup.store.guarded == nil)
            #expect(await setup.calls.first == call)
            #expect(await prompt.reasons == Array(repeating: reason, count: round))
        }
        await setup.client.resetCalls()
        for error in [VaultError.authenticationCancelled, .authenticationFailed, .authenticationUnavailable] {
            let task = Task { try await run(setup.store) }
            while await prompt.openPrompts == 0 { await Task.yield() }
            await prompt.answer(.failure(error))
            await #expect(throws: error) { try await task.value }
        }
        #expect(await setup.calls.isEmpty)
        #expect(!setup.store.isChanging)

        let locked = Task { try await run(setup.store) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        setup.vault.lock()
        await prompt.answer()
        await #expect(throws: VaultError.locked) { try await locked.value }
        #expect(await setup.calls.isEmpty)
    }

    @Test func whatTakesAccessAwayNeverAsks() async throws {
        let prompt = MockAuthenticator(error: .authenticationFailed)
        let setup = await Setup(.shop(inOrganization: true), authenticator: prompt)
        try await setup.store.setRole(.viewer, of: "shr_1", in: "prj_1")
        _ = try await setup.store.removeCollaborator("shr_1", from: "prj_1")
        try await setup.store.rotateKey(of: "prj_1")
        try await setup.store.setProtection(true, of: "env_1")
        try await setup.store.requestAccess(AccessAsk(secret: api, duration: .h1))
        try await setup.store.denyAccess("acc_1", in: "prj_1")
        try await setup.store.revokeAccess("acc_1", in: "prj_1")
        try await setup.store.revokeServiceAccount("sac_1", in: "prj_1")
        try await setup.store.revokeShare("shr_1")
        // Allowing an email takes nothing away. It hands out nothing either.
        _ = try await setup.store.allowEmail("noor@example.test")
        try await setup.store.disallowEmail("noor@example.test")
        #expect(prompt.calls == 0)
        #expect(setup.store.guarded == nil)
    }

    // MARK: People

    @Test func aPersonalProjectLoadsItsSeats() async {
        let setup = await Setup()
        await setup.people(dana)
        await setup.client.hold("limits prj_1")
        let loading = Task { await setup.store.loadPeople(ofProject: "prj_1") }
        await setup.holding("limits prj_1")
        #expect(setup.store.people["prj_1"]?.state == .loading)
        await setup.client.release("limits prj_1")
        await loading.value
        await setup.store.loadPeople(ofProject: "prj_1")
        #expect(await setup.calls.sorted() == ["limits prj_1", "people prj_1"])
        #expect(setup.store.people["prj_1"]?.collaborators == [dana])
        #expect(setup.store.people["prj_1"]?.seats == .init(used: 0, limit: 3))
        #expect(setup.store.limits?.projects == .init(used: 1, limit: 3))
        // The seats are the project's and stay on its page.
        #expect(setup.store.limits?.shares == nil)
        await setup.client.setLimits(.failure(.unsupportedCLI))
        await setup.store.reloadPeople(ofProject: "prj_1")
        #expect(setup.store.people["prj_1"]?.state == .ready)
        #expect(setup.store.people["prj_1"]?.seats == nil)
    }

    @Test func anOrganizationsProjectKeepsItsOwnRows() async {
        let setup = await Setup(.shop(inOrganization: true))
        let bob = WaitingMember(projectID: "prj_1", email: "bob@example.test", canApprove: true)
        await setup.client.setWaiting(.success([WaitingMember(projectID: "prj_2", email: "x@example.test", canApprove: true), bob]))
        await setup.client.setRotations(.success([PendingRotation(projectID: "prj_2", requestedAt: start)]))
        await setup.store.loadPeople(ofProject: "prj_1")
        #expect(await setup.calls.sorted() == ["people prj_1", "rotations", "waiting org_1"])
        #expect(setup.store.people["prj_1"]?.waiting == [bob])
        #expect(setup.store.people["prj_1"]?.pendingRotation == nil)
        await setup.client.setWaiting(.failure(.timedOut))
        await setup.store.reloadPeople(ofProject: "prj_1")
        #expect(setup.store.people["prj_1"]?.state == .ready)
        #expect(setup.store.people["prj_1"]?.waitingFailure == .timedOut)
        await setup.client.setPeople(.failure(.timedOut))
        await setup.store.reloadPeople(ofProject: "prj_1")
        #expect(setup.store.people["prj_1"]?.state == .failed(.timedOut))
        await setup.client.setPeople(.success(CollaboratorList(collaborators: [])))
        await setup.client.setWaiting(.failure(.signedOut(detail: nil)))
        await setup.store.reloadPeople(ofProject: "prj_1")
        #expect(setup.vault.phase == .failed(.signedOut(detail: nil)))
        #expect(setup.store.people.isEmpty)
    }

    @Test func aPriceCountsOnceAndForOnePersonOnly() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        func add(_ email: String, _ role: CollaboratorRole? = nil, price: String? = nil) async throws {
            try await setup.store.addCollaborator(setup.store.reviewCollaborator(email, role: role, in: "prj_1"), confirmedPrice: price)
        }
        await setup.client.setChangeError(.paymentConfirmationNeeded(price: "$1"))
        await #expect(throws: VaultError.paymentConfirmationNeeded(price: "$1")) { try await add("a@b") }
        await setup.client.setChangeError(nil)
        await setup.client.resetCalls()
        // A cancelled question keeps the price.
        prompt.error = .authenticationCancelled
        await #expect(throws: VaultError.authenticationCancelled) { try await add("a@b", price: "$1") }
        prompt.error = nil
        try await add("a@b", price: "$1")
        try await add("a@b", price: "$1")
        #expect(await setup.calls.filter { $0.hasPrefix("add") } == ["add a@b none prj_1 confirmed", "add a@b none prj_1"])

        for (email, role, price) in [("c@d", nil, "$1"), ("a@b", .viewer, "$1"), ("a@b", nil, "$2")] as [(String, CollaboratorRole?, String)] {
            await setup.client.setChangeError(.paymentConfirmationNeeded(price: "$1"))
            _ = try? await add("a@b")
            await setup.client.setChangeError(nil)
            await setup.client.resetCalls()
            try await add(email, role, price: price)
            #expect(await setup.calls.first?.hasSuffix("confirmed") == false)
        }
        #expect(prompt.calls == 10)
    }

    // MARK: Removing

    @Test func aRemovalSaysWhatHappened() async throws {
        let setup = await Setup()
        let store = setup.store
        await setup.people(dana)
        await store.loadPeople(ofProject: "prj_1")
        await store.loadAccess(ofProject: "prj_1")
        await store.loadSecrets(in: "env_1")
        func remove() async throws -> Bool { try await store.removeCollaborator("shr_1", from: "prj_1") }

        // Confirmed, with and without a new key.
        await setup.client.resetCalls()
        #expect(try await remove())
        #expect(await setup.calls.sorted() == ["access prj_1", "limits prj_1", "people prj_1", "remove shr_1", "secrets production"])
        await setup.client.setRemovalRotates(false)
        #expect(try await remove() == false)
        #expect(store.removing == nil)

        // In doubt, and the person is still there.
        await setup.client.setChangeError(.outcomeUnknown)
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "The Relic CLI ended without an answer.")) { _ = try await remove() }
        await setup.client.setChangeError(.network(detail: "No connection."))
        await #expect(throws: VaultError.network(detail: "No connection.")) { _ = try await remove() }

        // In doubt, and the list doesn't load.
        await setup.client.setPeople(.failure(.timedOut))
        await #expect(throws: VaultError.outcomeUnknown) { _ = try await remove() }

        // In doubt, and the person is gone.
        await setup.people()
        #expect(try await remove())
        await setup.client.setPeople(.success(CollaboratorList(collaborators: [], omitted: 1)))
        await #expect(throws: VaultError.outcomeUnknown) { _ = try await remove() }

        // Refused.
        await setup.client.setChangeError(.readOnly(detail: "No."))
        await #expect(throws: VaultError.readOnly(detail: "No.")) { _ = try await remove() }
    }

    @Test func aRemovalLooksAtAListFromAfterIt() async throws {
        let setup = await Setup()
        await setup.people(dana)
        await setup.store.loadPeople(ofProject: "prj_1")
        await setup.client.setChangeError(.outcomeUnknown)
        // The reload after the change is overtaken by one from the page.
        await setup.client.hold("remove")
        let removing = Task { try await setup.store.removeCollaborator("shr_1", from: "prj_1") }
        await setup.holding("remove")
        #expect(setup.store.removing?.share == "shr_1")
        await setup.client.hold("people")
        await setup.client.release("remove")
        await setup.holding("people")
        await setup.people()
        await setup.store.reloadPeople(ofProject: "prj_1")
        await setup.client.release("people")
        #expect(try await removing.value)
    }

    @Test func aRemovalSurvivesALock() async throws {
        for isGone in [false, true] {
            let setup = await Setup()
            await setup.people(dana)
            await setup.store.loadPeople(ofProject: "prj_1")
            await setup.client.setChangeError(.outcomeUnknown)
            await setup.client.hold("remove")
            let removing = Task { try await setup.store.removeCollaborator("shr_1", from: "prj_1") }
            await setup.holding("remove")
            setup.vault.lock()
            #expect(setup.store.removing?.project == "prj_1")
            #expect(setup.store.people.isEmpty)
            await setup.vault.unlock()
            await setup.store.loadProjects()
            await setup.store.loadPeople(ofProject: "prj_1")
            // It still runs, so nothing is said about it.
            #expect(setup.store.unfinished == nil)
            await #expect(throws: VaultError.busy) { try await setup.store.denyAccess("acc_1", in: "prj_1") }
            if isGone { await setup.people() }
            await setup.client.release("remove")
            await #expect(throws: VaultError.locked) { _ = try await removing.value }
            #expect(setup.store.removing == nil)
            #expect(setup.store.unfinished == (isGone ? nil : .removal(dana, "prj_1")))
            setup.store.dismissUnfinished()
            await setup.store.reloadPeople(ofProject: "prj_1")
            #expect(setup.store.unfinished == nil)
        }
    }

    @Test func aRemovalThatEndedBehindALockIsJudgedWithoutItsPage() async throws {
        // The answer comes while the app is locked, and after the unlock before the projects are back.
        for answersLocked in [true, false] {
            let setup = await Setup()
            await setup.people(dana)
            await setup.store.loadPeople(ofProject: "prj_1")
            await setup.client.setChangeError(.outcomeUnknown)
            await setup.client.hold("remove")
            let removing = Task { try await setup.store.removeCollaborator("shr_1", from: "prj_1") }
            await setup.holding("remove")
            setup.vault.lock()
            if answersLocked {
                await setup.client.release("remove")
                await #expect(throws: VaultError.locked) { _ = try await removing.value }
                #expect(setup.store.unfinished == nil)
                await setup.vault.unlock()
                await setup.store.loadProjects()
            } else {
                await setup.vault.unlock()
                await setup.store.loadProjects()
                #expect(setup.store.people.isEmpty)
                await setup.client.release("remove")
                await #expect(throws: VaultError.locked) { _ = try await removing.value }
            }
            // Nobody opens the page of the project. The store looks at its people all the same.
            for _ in 0..<100_000 where setup.store.unfinished == nil { await Task.yield() }
            #expect(setup.store.unfinished == .removal(dana, "prj_1"))
            #expect(setup.store.people["prj_1"]?.state == .ready)
        }

        // A project that is gone by then has nobody to name.
        let setup = await Setup()
        await setup.people(dana)
        await setup.store.loadPeople(ofProject: "prj_1")
        await setup.client.setChangeError(.outcomeUnknown)
        await setup.client.hold("remove")
        let removing = Task { try await setup.store.removeCollaborator("shr_1", from: "prj_1") }
        await setup.holding("remove")
        setup.vault.lock()
        await setup.client.release("remove")
        await #expect(throws: VaultError.locked) { _ = try await removing.value }
        await setup.client.setTree(.success(ProjectTree(projects: [])))
        await setup.vault.unlock()
        await setup.store.loadProjects()
        for _ in 0..<1_000 { await Task.yield() }
        #expect(setup.store.unfinished == nil)
        #expect(setup.store.people.isEmpty)
    }

    @Test func anUnseenUnfinishedRemovalComesBackAfterAnotherLock() async throws {
        for isSeen in [false, true] {
            let setup = await Setup()
            await setup.people(dana)
            await setup.store.loadPeople(ofProject: "prj_1")
            await setup.client.setChangeError(.outcomeUnknown)
            await setup.client.hold("remove")
            let removing = Task { try await setup.store.removeCollaborator("shr_1", from: "prj_1") }
            await setup.holding("remove")
            setup.vault.lock()
            await setup.client.release("remove")
            await #expect(throws: VaultError.locked) { _ = try await removing.value }
            await setup.vault.unlock()
            await setup.store.loadProjects()
            for _ in 0..<100_000 where setup.store.unfinished == nil { await Task.yield() }
            #expect(setup.store.unfinished == .removal(dana, "prj_1"))

            // The app locks again, with the notice shown or with nobody at the window.
            if isSeen { setup.store.dismissUnfinished() }
            setup.vault.lock()
            #expect(setup.store.unfinished == nil)
            await setup.vault.unlock()
            await setup.store.loadProjects()
            for _ in 0..<(isSeen ? 1_000 : 100_000) where setup.store.unfinished == nil { await Task.yield() }
            #expect(setup.store.unfinished == (isSeen ? nil : .removal(dana, "prj_1")))

            // Seen once, it is over.
            setup.store.dismissUnfinished()
            setup.vault.lock()
            await setup.vault.unlock()
            await setup.store.loadProjects()
            for _ in 0..<1_000 { await Task.yield() }
            #expect(setup.store.unfinished == nil)
        }
    }

    @Test func aRotationIsCheckedInTheSameWay() async throws {
        let setup = await Setup(.shop(inOrganization: true))
        let pending = PendingRotation(projectID: "prj_1", requestedAt: start)
        await setup.client.setRotations(.success([pending]))
        await setup.store.loadPeople(ofProject: "prj_1")
        await setup.client.setChangeError(.outcomeUnknown)
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "The Relic CLI ended without an answer.")) {
            try await setup.store.rotateKey(of: "prj_1")
        }
        await setup.client.setRotations(.success([]))
        try await setup.store.rotateKey(of: "prj_1")
        // Nothing waits now, so an empty list says nothing about another run.
        await #expect(throws: VaultError.outcomeUnknown) { try await setup.store.rotateKey(of: "prj_1") }
        #expect(setup.store.rotating == nil)
    }

    // MARK: Access

    @Test func readAccessForEveryCase() async {
        let setup = await Setup(.shop(inOrganization: true))
        let store = setup.store
        #expect(store.readAccess(to: SecretRef(environmentID: "env_2", key: "X")) == .open)
        #expect(store.readAccess(to: SecretRef(environmentID: "env_9", key: "X")) == .unknown(.notFound(.environment, detail: nil)))
        #expect(store.readAccess(to: api) == .checking)
        await setup.client.setAccess(.failure(.timedOut))
        await store.loadAccess(ofProject: "prj_1")
        #expect(store.readAccess(to: api) == .unknown(.timedOut))

        typealias F = ProjectFixtures
        let grant = F.access("acc_1", isGranted: true), request = F.access("acc_2", isGranted: false)
        let cases: [([AccessRequest], ReadAccess)] = [
            ([], .none(alone: false)),
            ([request], .requested(request)),
            ([request, grant], .granted(grant)),
            ([F.access("a", isGranted: true, isMine: false)], .none(alone: false)),
            ([F.access("a", isGranted: true, isFromMember: false)], .none(alone: false)),
            ([F.access("a", isGranted: true, keys: ["OTHER"])], .none(alone: false)),
            ([F.access("a", isGranted: true, environment: "dev")], .none(alone: false)),
            ([F.access("a", isGranted: true, allKeys: true, folder: "web")], .none(alone: false)),
            ([F.access("a", isGranted: true, endsAt: start)], .none(alone: false)),
        ]
        for (rows, expected) in cases {
            await setup.client.setAccess(.success(AccessList(requests: rows)))
            await store.reloadAccess(ofProject: "prj_1")
            #expect(store.readAccess(to: api) == expected)
        }
        let longer = F.access("acc_3", isGranted: true, allKeys: true, environment: "PRODUCTION", endsAt: start.addingTimeInterval(9_000))
        await setup.allow(grant, longer)
        await store.reloadAccess(ofProject: "prj_1")
        #expect(store.readAccess(to: api) == .granted(longer))
        // A grant for the root doesn't cover a folder.
        #expect(store.readAccess(to: SecretRef(environmentID: "env_1", folder: "web", key: "API_KEY")) == .none(alone: false))
        #expect(await setup.calls.allSatisfy { $0 == "access prj_1" })
    }

    @Test func aPersonAloneNeedsAnOverride() async {
        let setup = await Setup()
        await setup.client.hold("people")
        let loading = Task { await setup.store.loadAccess(ofProject: "prj_1") }
        await setup.holding("people")
        while setup.store.access["prj_1"]?.state != .ready { await Task.yield() }
        #expect(setup.store.readAccess(to: api) == .checking)
        await setup.client.release("people")
        await loading.value
        #expect(setup.store.readAccess(to: api) == .none(alone: true))
        await setup.people(dana)
        await setup.store.reloadPeople(ofProject: "prj_1")
        #expect(setup.store.readAccess(to: api) == .none(alone: false))
    }

    @Test func aReadNeedsAGrantBeforeTheQuestion() async {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        await setup.store.loadAccess(ofProject: "prj_1")
        await setup.store.values.show(api)
        #expect(setup.store.values.state == .failed(.show(api), .protectedEnvironment(detail: nil)))
        #expect(prompt.calls == 0)
        await setup.allow(ProjectFixtures.access("acc_1", isGranted: true))
        await setup.store.reloadAccess(ofProject: "prj_1")
        await setup.store.loadSecrets(in: "env_1")
        await setup.store.values.show(api)
        guard case .shown = setup.store.values.state else { Issue.record("not shown"); return }
        #expect(prompt.calls == 1)

        // The CLI has the last word, and the list is loaded again.
        setup.store.values.hide()
        await setup.client.resetCalls()
        await setup.client.setValue(.failure(.protectedEnvironment(detail: "This grant has expired.")))
        await setup.allow()
        await setup.store.values.show(api)
        #expect(setup.store.values.state == .failed(.show(api), .protectedEnvironment(detail: "This grant has expired.")))
        while await setup.calls != ["value /API_KEY", "access prj_1"] { await Task.yield() }
    }

    @Test func aGrantEndsByItself() async {
        let setup = await Setup()
        await setup.allow(ProjectFixtures.access("acc_1", isGranted: true, endsAt: start.addingTimeInterval(20)),
                          ProjectFixtures.access("acc_2", isGranted: false, endsAt: start.addingTimeInterval(60), isMine: false))
        await setup.store.loadAccess(ofProject: "prj_1")
        await setup.store.loadSecrets(in: "env_1")
        await setup.store.values.show(api)
        setup.timer.advance(19)
        guard case .shown = setup.store.values.state else { Issue.record("not shown"); return }
        setup.timer.advance(1)
        #expect(setup.store.values.state == .hidden)
        #expect(setup.store.readAccess(to: api) == .none(alone: true))
        #expect(setup.store.access["prj_1"]?.requests.map(\.id) == ["acc_2"])
        #expect(setup.store.waitingCount(for: "env_1") == 1)
        setup.timer.advance(40)
        #expect(setup.store.access["prj_1"]?.requests.isEmpty == true)
        #expect(setup.timer.pending == 0)
        await setup.allow(ProjectFixtures.access("acc_1", isGranted: true))
        await setup.store.reloadAccess(ofProject: "prj_1")
        #expect(setup.timer.pending == 1)
        setup.vault.lock()
        #expect(setup.timer.pending == 0)
    }

    @Test func rowsAreSortedByWhatIsUrgent() async {
        let setup = await Setup()
        typealias F = ProjectFixtures
        await setup.allow(
            F.access("new", isGranted: false, endsAt: start.addingTimeInterval(500), isMine: false),
            F.access("old", isGranted: false, endsAt: start.addingTimeInterval(400), isMine: true),
            F.access("late", isGranted: true, endsAt: start.addingTimeInterval(90)),
            F.access("soon", isGranted: true, endsAt: start.addingTimeInterval(9)),
            F.access("dev", isGranted: true, environment: "dev"))
        await setup.store.loadAccess(ofProject: "prj_1")
        let rows = setup.store.accessRows(for: "env_1")
        #expect(rows.waiting.map(\.id) == ["old", "new"])
        #expect(rows.grants.map(\.id) == ["soon", "late"])
        #expect(setup.store.waitingCount(for: "env_1") == 1)
        #expect(setup.store.accessRows(for: "env_2").grants.map(\.id) == ["dev"])
        #expect(setup.store.accessRows(for: "env_9").waiting.isEmpty)
    }

    @Test func changesOfAccessReloadWhatTheyTouch() async throws {
        let setup = await Setup(.shop(inOrganization: true))
        let ask = AccessAsk(secret: api, duration: .h1, reason: "x")
        #expect(try await setup.store.overrideProtection(ask) == start.addingTimeInterval(1_800))
        try await setup.store.setProtection(true, of: "env_1")
        #expect(await setup.calls == ["override API_KEY 1h", "access prj_1", "protect production", "project prj_1", "access prj_1"])
        await setup.client.resetCalls()
        // Also after a refusal: the list was old when the button was pressed.
        await setup.client.setChangeError(.commandFailed(status: 1, detail: "Closed."))
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Closed.")) { try await setup.store.denyAccess("acc_1", in: "prj_1") }
        #expect(await setup.calls == ["deny acc_1", "access prj_1"])
    }

    // MARK: Service accounts

    @Test func aTokenIsReturnedOnceAndCopiedLikeAValue() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        await setup.client.setAccounts(.success(ServiceAccountList(accounts: [ServiceAccount(id: "sac_new", name: "ci", tokenPrefix: "rsk")])))
        let created = try await setup.store.createServiceAccount(NewServiceAccount(name: " ci ", expiresInDays: 30), in: "prj_1")
        #expect(created.name == "ci")
        #expect(setup.store.serviceAccounts["prj_1"]?.accounts.map(\.id) == ["sac_new"])
        setup.store.copyToken(created.token)
        #expect(setup.clipboard.written == [created.token])
        #expect(prompt.calls == 1)
        setup.timer.advance(30)
        #expect(setup.clipboard.clears == 1)
        setup.vault.lock()
        setup.store.copyToken(created.token)
        #expect(setup.clipboard.written.count == 1)
        #expect(setup.store.serviceAccounts.isEmpty)
    }

    // MARK: Allowed emails

    @Test func allowedEmailsAreLoadedAfterEveryChange() async throws {
        let setup = await Setup(), store = setup.store
        let noor = AllowedEmail(email: "noor@example.test", allowedAt: start), dana = AllowedEmail(email: "dana@example.test", allowedAt: start)
        #expect(store.allowedEmails.state == .idle)
        await setup.client.hold("allowed")
        let loading = Task { await store.loadAllowedEmails() }
        await setup.holding("allowed")
        #expect(store.allowedEmails.state == .loading)
        await setup.client.release("allowed")
        await loading.value
        #expect(store.allowedEmails == ProjectStore.AllowedEmails(state: .ready))

        await setup.client.setAllowed(.success(AllowedEmailList(emails: [noor], omitted: 1)))
        #expect(try await store.allowEmail(" Noor@example.test ") == AllowedEmailAnswer(email: "noor@example.test", hasKeys: true))
        #expect(store.allowedEmails == ProjectStore.AllowedEmails(state: .ready, emails: [noor], omitted: 1))
        await setup.client.setHasKeys(false)
        await setup.client.setAllowed(.success(AllowedEmailList(emails: [dana, noor])))
        #expect(try await store.allowEmail("dana@example.test").hasKeys == false)

        // The rows stay until the new ones are here.
        await setup.client.setAllowed(.success(AllowedEmailList(emails: [dana])))
        await setup.client.hold("allowed")
        let removing = Task { try await store.disallowEmail("noor@example.test") }
        await setup.holding("allowed")
        #expect(store.allowedEmails.emails == [dana, noor])
        #expect(store.allowedEmails.isRefreshing)
        #expect(store.isChanging)
        #expect(store.guarded == nil)
        await #expect(throws: VaultError.busy) { _ = try await store.allowEmail("a@b") }
        await #expect(throws: VaultError.busy) { try await store.disallowEmail("dana@example.test") }
        await setup.client.release("allowed")
        try await removing.value
        #expect(store.allowedEmails.emails == [dana])
        #expect(await setup.calls == ["allowed", "allow  Noor@example.test ", "allowed", "allow dana@example.test", "allowed",
                                      "disallow noor@example.test", "allowed"])

        // Opened again, it starts without the rows from before.
        await setup.client.hold("allowed")
        let again = Task { await store.loadAllowedEmails() }
        await setup.holding("allowed")
        #expect(store.allowedEmails == ProjectStore.AllowedEmails(state: .loading, isRefreshing: true))
        await setup.client.release("allowed")
        await again.value
        #expect(store.allowedEmails.emails == [dana])
    }

    @Test func aRefusedEmailLoadsTheListOnlyWhenItIsOld() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadAllowedEmails()
        await setup.client.resetCalls()
        await #expect(throws: VaultError.invalidInput("Enter an email address.")) { _ = try await store.allowEmail("noor") }
        #expect(await setup.calls.isEmpty)
        let own = VaultError.invalidInput("This is your own email")
        await setup.client.setChangeError(own)
        await #expect(throws: own) { _ = try await store.allowEmail("sam@example.test") }
        #expect(await setup.calls == ["allow sam@example.test"])
        for error in [VaultError.notFound(.allowedEmail, detail: nil), .outcomeUnknown] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { try await store.disallowEmail("noor@example.test") }
            #expect(await setup.calls == ["disallow noor@example.test", "allowed"])
        }
        await setup.client.setAllowed(.failure(.unsupportedCLI))
        await store.loadAllowedEmails()
        #expect(store.allowedEmails == ProjectStore.AllowedEmails(state: .failed(.unsupportedCLI)))
        await setup.client.setAllowed(.failure(.signedOut(detail: nil)))
        await store.loadAllowedEmails()
        #expect(setup.vault.phase == .failed(.signedOut(detail: nil)))
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())
    }

    @Test func anAllowedEmailIsASuccessWithoutTheListToo() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadAllowedEmails()
        await setup.client.setAllowed(.failure(.timedOut))
        #expect(try await store.allowEmail("noor@example.test") == AllowedEmailAnswer(email: "noor@example.test", hasKeys: true))
        #expect(store.allowedEmails == ProjectStore.AllowedEmails(state: .failed(.timedOut)))
        #expect(!store.isChanging)
    }

    /// A change that a lock interrupted loads everything that is open again.
    @Test(arguments: [false, true]) func aClosedListIsNotLoadedAgain(isClosed: Bool) async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setAllowed(.success(AllowedEmailList(emails: [AllowedEmail(email: "noor@example.test", allowedAt: start)])))
        await setup.client.hold("allow a@b")
        let change = Task { try await store.allowEmail("a@b") }
        await setup.holding("allow a@b")
        setup.vault.lock()
        await setup.vault.unlock()
        await store.loadProjects()
        await store.loadAllowedEmails()
        #expect(store.allowedEmails.emails.count == 1)
        if isClosed { store.closeAllowedEmails() }
        await setup.client.resetCalls()
        await setup.client.release("allow a@b")
        await #expect(throws: VaultError.locked) { _ = try await change.value }
        let calls = await setup.calls
        #expect(calls.contains("projects"))
        #expect(calls.contains("allowed") == !isClosed)
        #expect(store.allowedEmails.emails.isEmpty == isClosed)
    }

    @Test func aLateAnswerDoesNotOpenTheListAgain() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setAllowed(.success(AllowedEmailList(emails: [AllowedEmail(email: "noor@example.test", allowedAt: start)])))
        await setup.client.hold("allowed")
        let late = Task { await store.loadAllowedEmails() }
        await setup.holding("allowed")
        store.closeAllowedEmails()
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())
        await setup.client.release("allowed")
        await late.value
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())

        // Nor does a change that was still running.
        await store.loadAllowedEmails()
        await setup.client.hold("disallow noor@example.test")
        let change = Task { try await store.disallowEmail("noor@example.test") }
        await setup.holding("disallow noor@example.test")
        store.closeAllowedEmails()
        await setup.client.resetCalls()
        await setup.client.release("disallow noor@example.test")
        try await change.value
        #expect(await setup.calls.isEmpty)
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())
    }

    @Test func aLockForgetsTheAllowedEmails() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setAllowed(.success(AllowedEmailList(emails: [AllowedEmail(email: "noor@example.test", allowedAt: start)])))
        await store.loadAllowedEmails()
        #expect(store.allowedEmails.emails.count == 1)
        await setup.client.hold("allowed")
        let late = Task { await store.reloadAllowedEmails() }
        await setup.holding("allowed")
        setup.vault.lock()
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())
        await setup.client.release("allowed")
        await late.value
        #expect(store.allowedEmails == ProjectStore.AllowedEmails())
        await setup.client.resetCalls()
        await store.loadAllowedEmails()
        await #expect(throws: VaultError.locked) { _ = try await store.allowEmail("a@b") }
        await #expect(throws: VaultError.locked) { try await store.disallowEmail("a@b") }
        #expect(await setup.calls.isEmpty)
        #expect(store.allowedEmails.state == .idle)
    }

    // MARK: Environment shares

    private static let sent = EnvironmentShare(id: "shr_1", revision: 1, keyCount: 2, project: "Shop", environment: "production",
                                               otherParty: "alice@example.test", updatedAt: start)
    private static let received = EnvironmentShare(id: "shr_2", revision: 3, keyCount: 1, project: nil, environment: nil,
                                                   otherParty: nil, updatedAt: start)
    private static let shares = EnvironmentShareList(ownKey: "cd34", received: [received], sent: [sent], omitted: 1)

    @Test func aShareReviewSaysWhatIsHandedOver() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setRequestChanges(["projectName": "Sh\u{202E}op", "recipientFingerprint": "ef56"])
        let review = try await store.reviewEnvironmentShare(of: "env_1", with: " Alice@example.test")
        #expect(review.project == "Sh op")
        #expect(review.environment == "production")
        #expect(review.email == " Alice@example.test".lowercased().trimmingCharacters(in: .whitespaces))
        #expect(review.keyFingerprint == "ef56")
        #expect(review.secretCount == 2)
        #expect(review.folderCount == 1)
        #expect(prompt.calls == 0)
        #expect(!store.isChanging)
        #expect(await setup.calls.isEmpty)
        #expect(await setup.client.reviews == ["share production env_1  Alice@example.test"])
        try await store.shareEnvironment(review)
        #expect(prompt.reasons == ["share production in Sh op with alice@example.test"])

        let refresh = try await store.reviewRefresh(of: "shr_1")
        #expect(refresh.secretCount == 0)
        #expect(refresh.folderCount == 0)
        // A review of one thing can't run the other.
        await #expect(throws: VaultError.reviewChanged) { try await store.shareEnvironment(refresh) }
        await #expect(throws: VaultError.reviewChanged) { try await store.refreshShare(review) }
        #expect(prompt.calls == 1)
    }

    @Test func aShareReviewFromBeforeALockIsOld() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        let share = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b"), refresh = try await store.reviewRefresh(of: "shr_1")
        setup.vault.lock()
        await #expect(throws: VaultError.locked) { try await store.shareEnvironment(share) }
        await #expect(throws: VaultError.locked) { try await store.refreshShare(refresh) }
        await #expect(throws: VaultError.locked) { _ = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b") }
        await #expect(throws: VaultError.locked) { _ = try await store.reviewRefresh(of: "shr_1") }
        await #expect(throws: VaultError.locked) { try await store.revokeShare("shr_1") }
        await setup.vault.unlock()
        await store.loadProjects()
        await #expect(throws: VaultError.reviewChanged) { try await store.shareEnvironment(share) }
        await #expect(throws: VaultError.reviewChanged) { try await store.refreshShare(refresh) }
        #expect(prompt.calls == 0)
        #expect(await setup.calls.allSatisfy { !$0.contains("consented") && !$0.hasPrefix("revoke") })

        // One that a lock interrupted is dropped.
        await setup.client.hold("check refresh")
        let late = Task { try await store.reviewRefresh(of: "shr_1") }
        await setup.holding("check refresh")
        setup.vault.lock()
        await setup.client.release("check refresh")
        await #expect(throws: VaultError.locked) { _ = try await late.value }
    }

    @Test func aShareReviewOfAnotherLoginIsNotShown() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadAccount()
        await setup.client.resetCalls()
        await #expect(throws: VaultError.reviewChanged) { _ = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b") }
        await #expect(throws: VaultError.reviewChanged) { _ = try await store.reviewRefresh(of: "shr_1") }
        #expect(await setup.calls.contains("account"))
        await setup.client.setRequestChanges(["ownerId": "user_1"])
        _ = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b")
        _ = try await store.reviewRefresh(of: "shr_1")
    }

    @Test func theSharesAreLoadedAfterEveryChange() async throws {
        let setup = await Setup(), store = setup.store
        #expect(store.environmentShares.state == .idle)
        // Closed, nothing loads them.
        try await store.shareEnvironment(store.reviewEnvironmentShare(of: "env_1", with: "a@b"))
        #expect(await setup.calls == ["share production a@b consented a@b"])
        await setup.client.setShares(.success(Self.shares))
        await store.loadEnvironmentShares()
        let all = ProjectStore.EnvironmentShares(state: .ready, ownKey: "cd34", received: [Self.received], sent: [Self.sent], omitted: 1)
        #expect(store.environmentShares == all)

        await setup.client.resetCalls()
        try await store.shareEnvironment(store.reviewEnvironmentShare(of: "env_1", with: "a@b"))
        try await store.refreshShare(store.reviewRefresh(of: "shr_1"))
        await setup.client.setShares(.success(EnvironmentShareList(ownKey: "cd34")))
        await setup.client.hold("shares")
        let ending = Task { try await store.revokeShare("shr_1") }
        await setup.holding("shares")
        // The rows stay until the new ones are here.
        #expect(store.environmentShares.sent == [Self.sent])
        #expect(store.environmentShares.isRefreshing && store.isChanging && store.guarded == nil)
        await #expect(throws: VaultError.busy) { try await store.revokeShare("shr_2") }
        await setup.client.release("shares")
        try await ending.value
        #expect(store.environmentShares == ProjectStore.EnvironmentShares(state: .ready, ownKey: "cd34"))
        #expect(await setup.calls == ["share production a@b consented a@b", "shares", "refresh shr_1 consented", "shares",
                                      "revoke share shr_1", "shares"])
    }

    @Test func aMissingShareLoadsTheList() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setRequestChanges(["ownerId": "user_1"])
        await store.loadEnvironmentShares()
        let gone = VaultError.notFound(.environmentShare, detail: nil)
        await setup.client.resetCalls()
        await setup.client.setReviews(false, error: gone)
        await #expect(throws: gone) { _ = try await store.reviewRefresh(of: "shr_1") }
        #expect(await setup.calls.contains("shares"))
        await setup.client.setReviews(false)
        let review = try await store.reviewRefresh(of: "shr_1")
        await setup.client.resetCalls()
        await setup.client.setChangeError(gone)
        await #expect(throws: gone) { try await store.revokeShare("shr_1") }
        await #expect(throws: gone) { try await store.refreshShare(review) }
        #expect(await setup.calls == ["revoke share shr_1", "shares", "refresh shr_1 consented", "shares"])
        // A refusal that says nothing about the list leaves it.
        await setup.client.resetCalls()
        await setup.client.setChangeError(.commandFailed(status: 1, detail: "No."))
        await #expect(throws: VaultError.self) { try await store.refreshShare(review) }
        #expect(await setup.calls == ["refresh shr_1 consented"])
    }

    @Test func aRefusedShareLoadsTheProject() async throws {
        let setup = await Setup(), store = setup.store
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) {
            _ = try await store.reviewEnvironmentShare(of: "env_9", with: "a@b")
        }
        await #expect(throws: VaultError.invalidInput("Enter an email address.")) {
            _ = try await store.reviewEnvironmentShare(of: "env_1", with: "noor")
        }
        #expect(await setup.client.reviews.isEmpty)
        await setup.client.setRequestChanges(["ownerId": "user_1"])
        let gone = VaultError.notFound(.environment, detail: nil)
        await setup.client.setReviews(false, error: gone)
        await #expect(throws: gone) { _ = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b") }
        #expect(await setup.calls.contains("project prj_1"))
        await setup.client.setReviews(false)
        let review = try await store.reviewEnvironmentShare(of: "env_1", with: "a@b")
        for error in [gone, .reviewChanged] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { try await store.shareEnvironment(review) }
            #expect(await setup.calls.contains("project prj_1"))
        }
    }

    @Test func aLockForgetsTheShares() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.setShares(.success(Self.shares))
        await store.loadEnvironmentShares()
        for ends in [{ setup.vault.lock() }, { store.closeEnvironmentShares() }] {
            await setup.vault.unlock()
            await store.loadEnvironmentShares()
            #expect(store.environmentShares.ownKey == "cd34")
            await setup.client.hold("shares")
            let late = Task { await store.reloadEnvironmentShares() }
            await setup.holding("shares")
            ends()
            #expect(store.environmentShares == ProjectStore.EnvironmentShares())
            await setup.client.release("shares")
            await late.value
            #expect(store.environmentShares == ProjectStore.EnvironmentShares())
        }
        await setup.client.setShares(.failure(.unsupportedCLI))
        await store.loadEnvironmentShares()
        #expect(store.environmentShares == ProjectStore.EnvironmentShares(state: .failed(.unsupportedCLI)))
        await setup.client.setShares(.failure(.signedOut(detail: nil)))
        await store.loadEnvironmentShares()
        #expect(setup.vault.phase == .failed(.signedOut(detail: nil)))
        #expect(store.environmentShares == ProjectStore.EnvironmentShares())
    }

    // MARK: Around it

    @Test func signingOutWaitsForAChange() async throws {
        let setup = await Setup()
        await setup.client.hold("deny")
        let denying = Task { try await setup.store.denyAccess("acc_1", in: "prj_1") }
        await setup.holding("deny")
        await #expect(throws: VaultError.busy) { try await setup.vault.signOut() }
        await setup.client.release("deny")
        try await denying.value

        await setup.items.holdNextOne()
        let leaving = Task { try await setup.vault.signOut() }
        while await !setup.items.isHolding { await Task.yield() }
        await #expect(throws: VaultError.busy) { try await setup.store.denyAccess("acc_1", in: "prj_1") }
        await setup.items.release()
        try await leaving.value
        #expect(setup.store.projects.isEmpty)
    }

    @Test func anArchivedProjectLosesItsPages() async throws {
        let setup = await Setup()
        await setup.store.loadPeople(ofProject: "prj_1")
        await setup.store.loadAccess(ofProject: "prj_1")
        await setup.store.loadServiceAccounts(ofProject: "prj_1")
        await setup.client.setTree(.success(ProjectTree(projects: [])))
        await setup.store.reloadProjects()
        #expect(setup.store.people.isEmpty)
        #expect(setup.store.access.isEmpty)
        #expect(setup.store.serviceAccounts.isEmpty)
    }
}
