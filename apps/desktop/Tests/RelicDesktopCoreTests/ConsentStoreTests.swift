import Foundation
import Testing
@testable import RelicDesktopCore

private let api = SecretRef(environmentID: "env_1", key: "API_KEY")
private let password = VaultFieldRef(itemID: "itm_1", field: "password", revision: 3)
private let link = NewVaultLink(field: "password", variable: "TOKEN", projectID: "prj_1", environment: "dev")

private func login(revision: Int = 3, name: String = "GitHub") -> VaultItem {
    Fixtures.item("itm_1", name, kind: "login", revision: revision)
}

private func detail(revision: Int = 3, fields: [String] = ["username", "password"]) -> VaultItemDetail {
    VaultItemDetail(id: "itm_1", revision: revision, fields: fields, links: [])
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let items = MockVaultClient(items: [login()])
    let prompt: any UserAuthenticating
    let clipboard = MockClipboard()
    let timer: ManualTimer
    let clock = TestClock()
    let vault: VaultStore
    let store: ProjectStore

    init(authenticator: any UserAuthenticating = MockAuthenticator(), inOrganization: Bool = false) async {
        let client = MockProjectClient(projects: [
            Project(id: "prj_1", name: ListedName("Shop"), organization: inOrganization ? ProjectOrganization(id: "org_1", name: "Acme") : nil, environments: [
                ProjectEnvironment(id: "env_1", name: ListedName("production")), ProjectEnvironment(id: "env_2", name: ListedName("dev")),
            ]),
        ])
        self.client = client
        let items = items, clock = clock
        prompt = authenticator
        timer = ManualTimer(clock: clock)
        vault = VaultStore(makeClient: { items }, authenticator: authenticator, requiresAuthentication: { false }, now: { clock.now })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: authenticator, clipboard: clipboard,
                             timer: timer.timer, now: { clock.now })
        await items.setDetail(detail())
        await vault.unlock()
        await vault.loadDetail(for: "itm_1")
        await store.loadProjects()
        await store.loadSecrets(in: "env_1")
        await client.resetCalls()
    }

    func holding(_ call: String) async { while await !client.isHolding(call) { await Task.yield() } }
    func holdingItem() async { while await !items.isHolding { await Task.yield() } }
    var calls: [String] { get async { await client.calls } }

    /// Locks, unlocks and loads the projects again.
    func relock() async {
        vault.lock()
        await vault.unlock()
        await store.loadProjects()
        await client.resetCalls()
    }
}

@MainActor
private func opened(_ prompt: HeldAuthenticator) async { while await prompt.openPrompts == 0 { await Task.yield() } }

@MainActor
@Suite("The consent in the stores")
struct ConsentStoreTests {
    typealias Run = @MainActor @Sendable (ProjectStore) async throws -> Void

    /// The commands of the project store that review and run in one call.
    nonisolated static let commands: [(review: String, call: String, reason: String, reload: [String], run: Run)] = [
        ("override env_1 API_KEY 30m", "override API_KEY 30m", "override the protection of production in Shop", ["access prj_1"], {
            _ = try await $0.overrideProtection(AccessAsk(secret: api, duration: .m30, reason: "x"))
        }),
        ("unprotect production env_1", "unprotect production", "remove protection from production in Shop", ["project prj_1", "access prj_1"], {
            try await $0.setProtection(false, of: "env_1")
        }),
    ]

    // MARK: Review, question, run

    @Test(arguments: commands.indices)
    func theStepsComeInOrder(_ index: Int) async throws {
        let command = Self.commands[index], prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        for hasReview in [true, false] {
            await setup.client.resetCalls()
            await setup.client.setReviews(hasReview)
            await setup.client.hold("check")
            let running = Task { try await command.run(store) }
            await setup.holding("check")
            #expect(store.guarded == .checking)
            #expect(store.isChanging)
            #expect(await prompt.openPrompts == 0)
            await #expect(throws: VaultError.busy) { try await store.denyAccess("acc_1", in: "prj_1") }
            await setup.client.release("check")
            await opened(prompt)
            #expect(store.guarded == .authenticating)
            #expect(await setup.calls.isEmpty)
            await setup.client.hold(command.call)
            await prompt.answer()
            await setup.holding(command.call)
            #expect(store.guarded == .running)
            await setup.client.release(command.call)
            try await running.value
            #expect(store.guarded == nil)
            #expect(!store.isChanging)
            #expect(await setup.client.reviews == [command.review])
            #expect(await setup.calls.filter { !$0.hasPrefix("limits") && !$0.hasPrefix("people") }
                == [command.call + (hasReview ? " consented" : "")] + command.reload)
        }
        #expect(await prompt.reasons == [command.reason, command.reason])
    }

    @Test(arguments: commands.indices)
    func aReviewThatFailsAsksNothing(_ index: Int) async throws {
        let command = Self.commands[index], prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        for error in [VaultError.timedOut, .invalidOutput, .network(detail: nil), .unsupportedCLI, .invalidInput("No."),
                      .commandFailed(status: 9, detail: nil)] {
            await setup.client.setReviews(true, error: error)
            await #expect(throws: error) { try await command.run(setup.store) }
            #expect(await setup.calls.isEmpty)
        }
        // Only this one says that the lists are old.
        await setup.client.setReviews(true, error: .notFound(.environment, detail: nil))
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) { try await command.run(setup.store) }
        #expect(await setup.calls.filter { !$0.hasPrefix("limits") && !$0.hasPrefix("people") } == command.reload)
        #expect(!setup.store.isChanging)
        #expect(setup.store.guarded == nil)

        await setup.client.setReviews(true, error: .signedOut(detail: nil))
        await #expect(throws: VaultError.signedOut(detail: nil)) { try await command.run(setup.store) }
        #expect(setup.vault.phase == .failed(.signedOut(detail: nil)))
        #expect(setup.store.projects.isEmpty)
        #expect(prompt.calls == 0)
    }

    @Test(arguments: commands.indices)
    func aLockEndsEveryStep(_ index: Int) async throws {
        let command = Self.commands[index]
        for phase in [GuardedStep.checking, .authenticating, .running] {
            let prompt = HeldAuthenticator()
            let setup = await Setup(authenticator: prompt), store = setup.store
            await setup.client.setReviews(true)
            if phase == .checking { await setup.client.hold("check") }
            if phase == .running { await setup.client.hold(command.call) }
            let running = Task { try await command.run(store) }
            if phase == .checking { await setup.holding("check") } else { await opened(prompt) }
            if phase == .running {
                await prompt.answer()
                await setup.holding(command.call)
            }
            #expect(store.guarded == phase)
            setup.vault.lock()
            #expect(store.guarded == nil)
            switch phase {
            case .checking: await setup.client.release("check")
            case .authenticating: await prompt.answer()
            case .running: await setup.client.release(command.call)
            }
            await #expect(throws: VaultError.locked) { try await running.value }
            #expect(await setup.calls.count == (phase == .running ? 1 : 0))
            #expect(await prompt.reasons.count == (phase == .checking ? 0 : 1))
            #expect(!store.isChanging)
        }
    }

    @Test(arguments: commands.indices)
    func aChangedReviewLoadsTheListsAgain(_ index: Int) async throws {
        let command = Self.commands[index]
        let setup = await Setup()
        await setup.client.setReviews(true)
        await setup.client.setChangeError(.reviewChanged)
        await #expect(throws: VaultError.reviewChanged) { try await command.run(setup.store) }
        #expect(await setup.calls.filter { !$0.hasPrefix("limits") && !$0.hasPrefix("people") } == [command.call + " consented"] + command.reload)
    }

    @Test func protectingHasNoReview() async throws {
        let setup = await Setup()
        await setup.client.setReviews(true)
        try await setup.store.setProtection(true, of: "env_1")
        #expect(await setup.client.reviews.isEmpty)
        #expect(await setup.calls.first == "protect production")
    }

    // MARK: Adding a person

    @Test func aPersonIsReviewedAndThenAdded() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setReviews(true)
        await setup.client.hold("check")
        let reviewing = Task { try await store.reviewCollaborator(" alice@example.test ", in: "prj_1") }
        await setup.holding("check")
        #expect(!store.isChanging)
        #expect(store.guarded == nil)
        await setup.client.release("check")
        let review = try await reviewing.value
        #expect(review.projectID == "prj_1")
        #expect(review.email == "alice@example.test")
        #expect(review.role == nil)
        #expect(review.keyFingerprint == "ab12")
        #expect(prompt.calls == 0)
        #expect(await setup.calls.isEmpty)

        try await store.addCollaborator(review)
        #expect(await setup.calls.first == "add alice@example.test none prj_1 consented alice@example.test")
        #expect(await setup.calls.contains("people prj_1"))
        #expect(await setup.client.reviews.count == 1)
        #expect(prompt.reasons == ["add alice@example.test to Shop"])
    }

    @Test func theAddressIsTheOneThatFoundTheAccount() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setReviews(true)
        let review = try await store.reviewCollaborator(" Alice@Example.test ", in: "prj_1")
        #expect(review.email == "alice@example.test")
        try await store.addCollaborator(review)
        // The run repeats what was typed, so that the CLI finds the same action again.
        #expect(await setup.calls.contains("add Alice@Example.test none prj_1 consented alice@example.test"))
        #expect(prompt.reasons == ["add alice@example.test to Shop"])
    }

    @Test func anOlderCLIHasNoFingerprint() async throws {
        let setup = await Setup()
        let review = try await setup.store.reviewCollaborator("alice@example.test", role: .editor, in: "prj_1")
        #expect(review.keyFingerprint == nil)
        #expect(review.role == .editor)
        try await setup.store.addCollaborator(review)
        #expect(await setup.calls.first == "add alice@example.test editor prj_1")
    }

    @Test func aReviewOfAPersonFailsLikeARead() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await #expect(throws: VaultError.invalidInput("Enter an email address.")) { _ = try await store.reviewCollaborator("alice", in: "prj_1") }
        await #expect(throws: VaultError.self) { _ = try await store.reviewCollaborator("a@b", role: .admin, in: "prj_1") }
        await #expect(throws: VaultError.notFound(.project, detail: nil)) { _ = try await store.reviewCollaborator("a@b", in: "prj_9") }
        #expect(await setup.client.reviews.isEmpty)
        for error in [VaultError.invalidInput("User not found"), .timedOut, .planRequired(detail: nil, upgradeURL: nil)] {
            await setup.client.setReviews(true, error: error)
            await #expect(throws: error) { _ = try await store.reviewCollaborator("a@b", in: "prj_1") }
        }
        #expect(await setup.calls.isEmpty)
        await setup.client.setReviews(true, error: .notFound(.project, detail: nil))
        await #expect(throws: VaultError.notFound(.project, detail: nil)) { _ = try await store.reviewCollaborator("a@b", in: "prj_1") }
        #expect(await setup.calls.contains("people prj_1"))
        await setup.client.setReviews(true, error: .noKeys(detail: nil))
        await #expect(throws: VaultError.noKeys(detail: nil)) { _ = try await store.reviewCollaborator("a@b", in: "prj_1") }
        #expect(setup.vault.phase == .failed(.noKeys(detail: nil)))
        #expect(prompt.calls == 0)
    }

    @Test func aPaidPersonIsAskedAboutTwiceAndReviewedOnce() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setReviews(true)
        let review = try await store.reviewCollaborator("alice@example.test", in: "prj_1")
        let price = VaultError.paymentConfirmationNeeded(price: "$1")
        await setup.client.setChangeError(price)
        await #expect(throws: price) { try await store.addCollaborator(review) }
        // Another price isn't the one that the person saw.
        await #expect(throws: price) { try await store.addCollaborator(review, confirmedPrice: "$2") }
        await setup.client.setChangeError(nil)
        try await store.addCollaborator(review, confirmedPrice: "$1")
        let added = "add alice@example.test none prj_1"
        #expect(await setup.calls.filter { $0.hasPrefix("add") } == [
            "\(added) consented alice@example.test", "\(added) consented alice@example.test", "\(added) confirmed consented alice@example.test",
        ])
        #expect(await setup.client.reviews.count == 1)
        #expect(prompt.calls == 3)
    }

    /// Through the real client: the second run has a ticket of its own for the same action.
    @Test func aPaidPersonNeedsTwoTickets() async throws {
        let tickets = ConsentTickets(), used = Locked<[String]>([])
        let runner = MockRunner { request in
            if request.arguments.contains("--review") { return CommandResult(status: 0, stdout: Data(#"{"action":\#(ConsentFixtures.texts[5])}"#.utf8)) }
            guard request.arguments[1] == "add" else { return CommandResult(status: 0, stdout: ProjectFixtures.projectsJSON) }
            let ticket = String(String(decoding: request.standardInput ?? Data(), as: UTF8.self).dropFirst(11).prefix(64))
            used.change { $0.append(ticket) }
            #expect(tickets.decide(ticketDigest: ConsentCrypto.digest(ticket), action: ConsentFixtures.texts[5], processID: getpid()) == .approve)
            return request.arguments.contains("--yes")
                ? CommandResult(status: 0, stdout: Data(#"{"status":"added","projectId":"prj_1","email":"alice@example.test"}"#.utf8))
                : CommandResult(status: 1, stdout: ProjectFixtures.paymentJSON)
        }
        let client = RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in [:] },
                                    support: CLIOptionSupport(), sessionSupport: SessionSupport(), tickets: tickets)
        let prompt = MockAuthenticator(), items = MockVaultClient()
        let vault = VaultStore(makeClient: { items }, authenticator: prompt, requiresAuthentication: { false })
        let store = ProjectStore(vault: vault, makeClient: { client }, authenticator: prompt, clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        let review = try await store.reviewCollaborator("alice@example.test", in: "prj_1"), price = "Adding a project costs $2/month."
        await #expect(throws: VaultError.paymentConfirmationNeeded(price: price)) { try await store.addCollaborator(review) }
        try await store.addCollaborator(review, confirmedPrice: price)
        #expect(Set(used.value).count == 2)
        #expect(tickets.count == 0)
        #expect(prompt.calls == 2)
    }

    @Test func aReviewDoesntOutliveALock() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setReviews(true)
        let person = try await store.reviewCollaborator("alice@example.test", in: "prj_1")
        let request = try await store.reviewAccess("acc_1", in: "prj_1")
        setup.vault.lock()
        await #expect(throws: VaultError.locked) { try await store.addCollaborator(person) }
        await #expect(throws: VaultError.locked) { try await store.approveAccess(request) }
        await setup.vault.unlock()
        await store.loadProjects()
        await setup.client.resetCalls()
        await #expect(throws: VaultError.reviewChanged) { try await store.addCollaborator(person) }
        await #expect(throws: VaultError.reviewChanged) { try await store.approveAccess(request) }
        #expect(await setup.calls.isEmpty)
        #expect(prompt.calls == 0)

        // One that is on its way isn't returned.
        await setup.client.hold("check")
        await setup.client.hold("review")
        let late = Task { try await store.reviewCollaborator("alice@example.test", in: "prj_1") }
        let later = Task { try await store.reviewAccess("acc_1", in: "prj_1") }
        await setup.holding("check")
        await setup.holding("review")
        await setup.relock()
        await setup.client.release("check")
        await setup.client.release("review")
        await #expect(throws: VaultError.locked) { _ = try await late.value }
        await #expect(throws: VaultError.locked) { _ = try await later.value }
    }

    // MARK: Giving a waiting member access

    private static let give = "give Bob@Example.test prj_1 org_1"

    @Test func givingAccessGoesReviewQuestionRun() async throws {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt, inOrganization: true), store = setup.store
        for hasReview in [true, false] {
            await setup.client.resetCalls()
            await setup.client.setReviews(hasReview)
            await setup.client.hold("check")
            let running = Task { try await store.giveAccess(to: "Bob@Example.test", in: "prj_1") }
            await setup.holding("check")
            #expect(store.guarded == .checking)
            #expect(store.isChanging)
            #expect(await prompt.openPrompts == 0)
            await setup.client.release("check")
            await opened(prompt)
            #expect(store.guarded == .authenticating)
            #expect(await setup.client.reviews == [Self.give])
            #expect(await setup.calls.isEmpty)
            await prompt.answer()
            try await running.value
            #expect(store.guarded == nil)
            let calls = await setup.calls
            #expect(calls.first == Self.give + (hasReview ? " consented Bob@Example.test" : ""))
            #expect(calls.filter { $0.hasPrefix("give") }.count == 1)
            #expect(calls.contains("people prj_1") && calls.contains("waiting org_1"))
        }
        // The reviewed address when there is one, else the row's. The client refuses a review with another one.
        #expect(await prompt.reasons == ["give Bob@Example.test access to Shop", "give Bob@Example.test access to Shop"])
    }

    @Test func withoutTheQuestionNobodyGetsAccess() async throws {
        for hasReview in [true, false] {
            for error in [VaultError.authenticationCancelled, .authenticationFailed, .authenticationUnavailable] {
                let prompt = MockAuthenticator(error: error)
                let setup = await Setup(authenticator: prompt, inOrganization: true)
                await setup.client.setReviews(hasReview)
                await #expect(throws: error) { try await setup.store.giveAccess(to: "bob@example.test", in: "prj_1") }
                #expect(await setup.client.reviews.count == 1)
                #expect(await setup.calls.isEmpty)
                #expect(prompt.calls == 1)
                #expect(!setup.store.isChanging)
            }
        }
    }

    @Test func aRefusedReviewOfAWaitingMemberAsksNothing() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt, inOrganization: true)
        for error in [VaultError.commandFailed(status: 1, detail: "Not ready to approve: bob@example.test."), .invalidOutput, .timedOut] {
            await setup.client.setReviews(true, error: error)
            await #expect(throws: error) { try await setup.store.giveAccess(to: "bob@example.test", in: "prj_1") }
        }
        #expect(await setup.calls.isEmpty)
        #expect(prompt.calls == 0)

        // Another key or another member by the time of the run. The list is loaded again.
        await setup.client.setReviews(true)
        await setup.client.setChangeError(.reviewChanged)
        await #expect(throws: VaultError.reviewChanged) { try await setup.store.giveAccess(to: "bob@example.test", in: "prj_1") }
        #expect(await setup.calls.contains("waiting org_1"))
        #expect(prompt.calls == 1)
    }

    /// The row was old. Both ways load the people again, and the title over the sentence names the person.
    @Test func aMemberWhoCantGetTheKeyLeavesTheList() async throws {
        let gone = VaultError.notFound(.waitingMember, detail: nil), prompt = MockAuthenticator()
        #expect(gone.brief == "They are no longer waiting, or have no master password yet.")
        #expect(gone.saysListsAreOld)
        let setup = await Setup(authenticator: prompt, inOrganization: true), store = setup.store
        for isFromReview in [true, false] {
            await setup.client.setWaiting(.success([WaitingMember(projectID: "prj_1", email: "bob@example.test", canApprove: true)]))
            await store.reloadPeople(ofProject: "prj_1")
            #expect(store.people["prj_1"]?.waiting.count == 1)
            await setup.client.setWaiting(.success([]))
            await setup.client.setReviews(isFromReview, error: isFromReview ? gone : nil)
            await setup.client.setChangeError(isFromReview ? nil : gone)
            await #expect(throws: gone) { try await store.giveAccess(to: "bob@example.test", in: "prj_1") }
            #expect(store.people["prj_1"]?.waiting.isEmpty == true)
            #expect(prompt.calls == (isFromReview ? 0 : 1))
        }
    }

    @Test func aLockEndsGivingAccessBeforeTheRun() async throws {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt, inOrganization: true), store = setup.store
        await setup.client.setReviews(true)
        await setup.client.hold("check")
        let checking = Task { try await store.giveAccess(to: "bob@example.test", in: "prj_1") }
        await setup.holding("check")
        await setup.relock()
        await setup.client.release("check")
        await #expect(throws: VaultError.locked) { try await checking.value }
        #expect(await prompt.reasons.isEmpty)

        let asking = Task { try await store.giveAccess(to: "bob@example.test", in: "prj_1") }
        await opened(prompt)
        setup.vault.lock()
        await prompt.answer()
        await #expect(throws: VaultError.locked) { try await asking.value }
        #expect(await setup.calls.isEmpty)
    }

    // MARK: Approving a request

    @Test func aRequestIsReviewedAndApproved() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        await setup.client.setRequestChanges([
            "projectName": "Sh\u{202E}op", "environment": "Prod\nuction", "folder": "web", "requesterName": "Al\u{202E}ice",
            "reason": "line\nbreak", "requestKind": "secrets",
        ])
        let review = try await store.reviewAccess("acc_1", in: "prj_1", for: .h1)
        #expect(review.requestID == "acc_1")
        #expect(!review.isFromMember)
        #expect(review.project == "Sh op")
        #expect(review.environment == "Prod uction")
        #expect(review.folder == "web")
        #expect(review.requesterEmail == "alice@example.test")
        #expect(review.requesterName == "Al ice")
        #expect(review.keys == ["A", "B"])
        #expect(!review.allKeys)
        #expect(review.duration == 3600)
        #expect(review.reason == "line break")
        #expect(review.keyFingerprint == "ab12")
        #expect(prompt.calls == 0)
        #expect(await setup.calls == ["review acc_1 1h"])
        #expect(!store.isChanging)

        try await store.approveAccess(review)
        #expect(await setup.calls.filter { !$0.hasPrefix("limits") && !$0.hasPrefix("people") } == ["review acc_1 1h", "approve acc_1 1h", "access prj_1"])
        #expect(prompt.reasons == ["approve alice@example.test’s access to Prod uction in Sh op"])
    }

    @Test func aRequestWithoutExtras() async throws {
        let setup = await Setup()
        let review = try await setup.store.reviewAccess("acc_1", in: "prj_1")
        #expect(review.isFromMember)
        #expect(review.duration == 1800)
        #expect(review.folder == nil)
        #expect(review.requesterName == nil)
        #expect(review.reason == nil)
        try await setup.store.approveAccess(review)
        #expect(await setup.calls.contains("approve acc_1 -"))
        // The request of another project isn't the one that was opened.
        await setup.client.setRequestChanges(["projectId": "prj_2"])
        await #expect(throws: VaultError.invalidOutput) { _ = try await setup.store.reviewAccess("acc_1", in: "prj_1") }
    }

    /// The action names who approves. CLI 0.17.0 doesn't, and a store without the account can't compare.
    @Test func aReviewOfAnotherLoginIsNotShown() async throws {
        let setup = await Setup(), store = setup.store
        await store.loadAccount()
        #expect(store.account?.id == "user_1")
        await setup.client.resetCalls()
        await #expect(throws: VaultError.reviewChanged) { _ = try await store.reviewAccess("acc_1", in: "prj_1") }
        #expect(await setup.calls.contains("account"))
        #expect(await setup.calls.contains("access prj_1"))
        await setup.client.setRequestChanges(["approverId": "user_1"])
        #expect(try await store.reviewAccess("acc_1", in: "prj_1").requestID == "acc_1")
    }

    @Test func aFailedApprovalLoadsTheListAgain() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), store = setup.store
        let review = try await store.reviewAccess("acc_1", in: "prj_1")
        for error in [VaultError.reviewChanged, .confirmationFailed, .outcomeUnknown, .commandFailed(status: 1, detail: "Closed.")] {
            await setup.client.resetCalls()
            await setup.client.setChangeError(error)
            await #expect(throws: error) { try await store.approveAccess(review) }
            #expect(await setup.calls.contains("access prj_1"))
        }
        await setup.client.resetCalls()
        await setup.client.setChangeError(.unsupportedCLI)
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await store.reviewAccess("acc_1", in: "prj_1") }
        #expect(await setup.calls == ["review acc_1 -"])
        prompt.error = .authenticationCancelled
        await #expect(throws: VaultError.authenticationCancelled) { try await store.approveAccess(review) }
        #expect(await setup.calls == ["review acc_1 -"])
    }

    @Test func aLongNameIsShortInTheQuestion() {
        let long = String(repeating: "a", count: 90)
        let reason = AuthenticationReason.approveAccess(of: long + "@example.test", environment: long, project: "Shop")
        #expect(reason.count < 190)
        #expect(reason.hasSuffix(" in Shop"))
        #expect(AuthenticationReason.show("password", of: long).count == "show password of ".count + 64)
    }

    // MARK: Linking a field

    @Test func aLinkIsReviewedFirst() async throws {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt), vault = setup.vault
        await setup.items.setReviews(true)
        await setup.items.holdNextOne()
        let linking = Task { try await vault.link("itm_1", as: link) }
        await setup.holdingItem()
        #expect(vault.guarded == .checking)
        #expect(vault.isSaving)
        await #expect(throws: VaultError.busy) { try await vault.delete("itm_1") }
        await setup.items.release()
        await opened(prompt)
        #expect(vault.guarded == .authenticating)
        #expect(await setup.items.changes.isEmpty)
        await setup.items.holdNextOne()
        await prompt.answer()
        await setup.holdingItem()
        #expect(vault.guarded == .running)
        await setup.items.release()
        try await linking.value
        #expect(vault.guarded == nil)
        #expect(await setup.items.changes == ["link itm_1 TOKEN consented TOKEN"])
        #expect(await prompt.reasons == ["link a field of GitHub to Shop"])
    }

    @Test func anExistingVariableIsFoundBeforeTheQuestion() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        let taken = VaultError.linkWouldReplace(variable: "TOKEN", place: "dev")
        await setup.items.setReviews(true, error: taken)
        let lists = await setup.items.listCalls
        await #expect(throws: taken) { try await setup.vault.link("itm_1", as: link) }
        #expect(prompt.calls == 0)
        #expect(await setup.items.listCalls == lists)
        await setup.items.setReviews(true)
        var replacing = link
        replacing.replacesExisting = true
        try await setup.vault.link("itm_1", as: replacing)
        #expect(await setup.items.reviews == ["link itm_1 TOKEN", "link itm_1 TOKEN replacing"])
        #expect(await setup.items.changes == ["link itm_1 TOKEN replacing consented TOKEN replacing"])
        #expect(prompt.calls == 1)
    }

    @Test func aLinkLoadsTheItemAgainWhenItIsOld() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt)
        await setup.items.setReviews(true)
        await setup.items.setChangeError(.reviewChanged)
        let lists = await setup.items.listCalls, details = await setup.items.showCalls.count
        await #expect(throws: VaultError.reviewChanged) { try await setup.vault.link("itm_1", as: link) }
        #expect(await setup.items.listCalls == lists + 1)
        #expect(await setup.items.showCalls.count == details + 1)

        await setup.items.setReviews(true, error: .notFound(.item, detail: nil))
        await setup.items.setItems([])
        await #expect(throws: VaultError.notFound(.item, detail: nil)) { try await setup.vault.link("itm_1", as: link) }
        #expect(setup.vault.items.isEmpty)
        #expect(prompt.calls == 1)
    }

    @Test func aLinkEndsWithALockOrTheSession() async throws {
        for phase in [GuardedStep.checking, .authenticating, .running] {
            let prompt = HeldAuthenticator()
            let setup = await Setup(authenticator: prompt), vault = setup.vault
            await setup.items.setReviews(true)
            if phase == .checking { await setup.items.holdNextOne() }
            let linking = Task { try await vault.link("itm_1", as: link) }
            if phase == .checking { await setup.holdingItem() } else { await opened(prompt) }
            if phase == .running {
                await setup.items.holdNextOne()
                await prompt.answer()
                await setup.holdingItem()
            }
            #expect(vault.guarded == phase)
            vault.lock()
            if phase == .authenticating { await prompt.answer() } else { await setup.items.release() }
            await #expect(throws: VaultError.locked) { try await linking.value }
            #expect(await setup.items.changes.count == (phase == .running ? 1 : 0))
            #expect(await prompt.reasons.count == (phase == .checking ? 0 : 1))
            #expect(!vault.isSaving)
        }
        let setup = await Setup()
        await setup.items.setReviews(true, error: .cliLocked(detail: nil))
        await #expect(throws: VaultError.cliLocked(detail: nil)) { try await setup.vault.link("itm_1", as: link) }
        #expect(setup.vault.phase == .failed(.cliLocked(detail: nil)))
    }
}

@MainActor
@Suite("The value of a vault field")
struct VaultFieldTests {
    @Test func aFieldIsShownFor30Seconds() async throws {
        let prompt = HeldAuthenticator()
        let setup = await Setup(authenticator: prompt), values = setup.store.values
        await setup.items.holdNextOne()
        let showing = Task { await values.showField(password) }
        await opened(prompt)
        #expect(values.state == .authenticating(.showField(password)))
        #expect(await setup.items.changes.isEmpty)
        await prompt.answer()
        await setup.holdingItem()
        #expect(values.state == .loading(.showField(password)))
        await setup.items.release()
        await showing.value
        #expect(values.state == .shown(.field(password, SecretValue("synthetic-field")), until: setup.clock.now.addingTimeInterval(30)))
        #expect(await setup.items.changes == ["reveal itm_1 password 3"])
        #expect(await prompt.reasons == ["show password of GitHub"])

        // The shown field is copied without another question.
        #expect(await values.copyField(password))
        #expect(setup.clipboard.written == [SecretValue("synthetic-field")])
        guard case .shown = values.state else { Issue.record("hidden by the copy"); return }
        setup.timer.advance(30)
        #expect(values.state == .hidden)
        #expect(setup.clipboard.clears == 1)
        #expect(await prompt.reasons.count == 1)
    }

    @Test func aCopyAsksAndShowsNothing() async {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), values = setup.store.values
        for _ in 0..<2 { #expect(await values.copyField(password)) }
        #expect(values.state == .hidden)
        #expect(prompt.reasons == ["copy password of GitHub", "copy password of GitHub"])
        #expect(setup.clipboard.written.count == 2)
        prompt.error = .authenticationCancelled
        #expect(await values.copyField(password) == false)
        #expect(values.state == .failed(.copyField(password), .authenticationCancelled))
        #expect(setup.clipboard.written.count == 2)
    }

    @Test func whatIsNotOnScreenIsNotAskedFor() async {
        let prompt = MockAuthenticator()
        let setup = await Setup(authenticator: prompt), values = setup.store.values
        await setup.items.setItems([login(), Fixtures.item("itm_2", "Other")])
        await setup.vault.reload()
        let cases: [(VaultFieldRef, VaultError)] = [
            (VaultFieldRef(itemID: "itm_9", field: "password", revision: 3), .notFound(.item, detail: nil)),
            (VaultFieldRef(itemID: "itm_2", field: "value", revision: 1), .invalidInput("Load this item first.")),
            (VaultFieldRef(itemID: "itm_1", field: "url", revision: 3), .invalidInput("This item doesn’t have that field.")),
            (VaultFieldRef(itemID: "itm_1", field: "password", revision: 2), .reviewChanged),
            (VaultFieldRef(itemID: "itm_1", field: "password", revision: 4), .reviewChanged),
        ]
        for (field, error) in cases {
            await values.showField(field)
            #expect(values.state == .failed(.showField(field), error))
        }
        setup.vault.lock()
        await values.showField(password)
        #expect(values.state == .hidden)
        #expect(prompt.calls == 0)
        #expect(await setup.items.changes.isEmpty)
    }

    @Test func aChangedItemIsLoadedAgain() async throws {
        let setup = await Setup(), values = setup.store.values
        await setup.items.setFieldError(.reviewChanged)
        await setup.items.setItems([login(revision: 4)])
        await setup.items.setDetail(detail(revision: 4))
        await values.showField(password)
        #expect(values.state == .failed(.showField(password), .reviewChanged))
        #expect(setup.vault.items.first?.revision == 4)
        guard case .loaded(let newer)? = setup.vault.details["itm_1"] else { Issue.record("not loaded"); return }
        #expect(newer.revision == 4)
        await setup.items.setFieldError(nil)
        await values.showField(VaultFieldRef(itemID: "itm_1", field: "password", revision: 4))
        guard case .shown = values.state else { Issue.record("not shown"); return }
    }

    @Test func otherFailuresStay() async {
        let setup = await Setup(), values = setup.store.values
        let lists = await setup.items.listCalls
        for error in [VaultError.unsupportedCLI, .confirmationFailed, .timedOut] {
            await setup.items.setFieldError(error)
            await values.showField(password)
            #expect(values.state == .failed(.showField(password), error))
        }
        #expect(await setup.items.listCalls == lists)
        await setup.items.setFieldError(.signedOut(detail: nil))
        await values.showField(password)
        #expect(values.state == .hidden)
        #expect(setup.vault.phase == .failed(.signedOut(detail: nil)))
    }

    @Test func aLockDropsAFieldThatWaits() async {
        for isAsking in [true, false] {
            let prompt = HeldAuthenticator()
            let setup = await Setup(authenticator: prompt), values = setup.store.values
            await setup.items.holdNextOne()
            let copying = Task { await values.copyField(password) }
            await opened(prompt)
            if !isAsking {
                await prompt.answer()
                await setup.holdingItem()
            }
            setup.vault.lock()
            #expect(values.state == .hidden)
            if isAsking { await prompt.answer() } else { await setup.items.release() }
            #expect(await copying.value == false)
            #expect(setup.clipboard.written.isEmpty)
            #expect(await setup.items.changes.count == (isAsking ? 0 : 1))
        }
        let setup = await Setup(), values = setup.store.values
        await values.showField(password)
        setup.vault.lock()
        #expect(values.state == .hidden)
    }

    @Test func oneValueIsShownInTheWholeApp() async {
        let setup = await Setup(), values = setup.store.values
        await values.show(api)
        guard case .shown(.value(api, _), _) = values.state else { Issue.record("no secret"); return }
        await values.showField(password)
        guard case .shown(.field(password, _), _) = values.state else { Issue.record("no field"); return }
        await values.show(api)
        guard case .shown(.value(api, _), _) = values.state else { Issue.record("no secret again"); return }
        #expect(setup.timer.pending == 1)
    }

    @Test func aFieldHidesWithItsRevision() async throws {
        let setup = await Setup(), values = setup.store.values
        func show(_ field: VaultFieldRef) async {
            await values.showField(field)
            guard case .shown = values.state else { Issue.record("not shown"); return }
        }
        await show(password)
        // The same item again, and what happens to projects, change nothing.
        await setup.vault.reload()
        await setup.store.reloadProjects()
        guard case .shown = values.state else { Issue.record("hidden by a reload"); return }
        await setup.items.setItems([login(revision: 4)])
        await setup.items.setDetail(detail(revision: 4))
        await setup.vault.reload()
        #expect(values.state == .hidden)

        await setup.vault.loadDetail(for: "itm_1")
        await show(VaultFieldRef(itemID: "itm_1", field: "password", revision: 4))
        await setup.items.setDetail(detail(revision: 5))
        try await setup.vault.setExpiry(nil, of: "itm_1")
        #expect(values.state == .hidden)

        await setup.items.setItems([login(revision: 5)])
        await setup.vault.reload()
        await show(VaultFieldRef(itemID: "itm_1", field: "password", revision: 5))
        await setup.items.setItems([])
        await setup.vault.reload()
        #expect(values.state == .hidden)
    }

    @Test func aFieldHidesWhenAVaultChangeStarts() async throws {
        let setup = await Setup(), values = setup.store.values, vault = setup.vault
        func show() async {
            await values.showField(password)
            guard case .shown = values.state else { Issue.record("not shown"); return }
        }
        // The item keeps its revision, so only the start of the change can hide the field.
        func hidesAtTheStart(of change: @escaping @MainActor @Sendable () async throws -> Void) async throws {
            await show()
            await setup.items.holdNextOne()
            let changing = Task { try await change() }
            await setup.holdingItem()
            #expect(values.state == .hidden)
            await setup.items.release()
            try await changing.value
        }
        try await hidesAtTheStart { try await vault.setExpiry(nil, of: "itm_1") }
        try await hidesAtTheStart { try await vault.changeMasterPassword(from: SecretValue("synthetic-old"), to: SecretValue("synthetic-new")) }

        await show()
        try await vault.add(.api(name: "Stripe", value: "synthetic"))
        #expect(values.state == .hidden)

        try await hidesAtTheStart { try await vault.signOut() }
    }

    @Test func aFieldThatChangedWhileItWasReadIsNotShown() async {
        let setup = await Setup(), values = setup.store.values
        await setup.items.holdNextOne()
        let copying = Task { await values.copyField(password) }
        await setup.holdingItem()
        await setup.items.setItems([login(revision: 4)])
        await setup.items.setDetail(detail(revision: 4))
        await setup.vault.reload()
        await setup.items.release()
        #expect(await copying.value == false)
        #expect(values.state == .failed(.copyField(password), .reviewChanged))
        #expect(setup.clipboard.written.isEmpty)
    }
}

private final class Locked<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Value
    init(_ value: Value) { stored = value }
    var value: Value { lock.withLock { stored } }
    func change(_ body: (inout Value) -> Void) { lock.withLock { body(&stored) } }
}
