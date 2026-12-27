import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Relic CLI client")
struct RelicCLIClientTests {
    private func client(_ runner: MockRunner,
                        verify: @escaping @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable = { $0 }) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: verify, runner: runner,
                       environment: { _ in ["PATH": "/usr/bin"] }, support: CLIOptionSupport(), sessionSupport: SessionSupport())
    }

    @Test func listUsesFixedArgumentsAndNoStdin() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.listJSON) }
        let items = try await client(runner).listItems().items
        #expect(items.map(\.id) == ["itm_a1", "itm_b2"])
        let request = try #require(runner.requests.first)
        #expect(request.executableURL.path == Fixtures.executable.resolvedPath)
        #expect(request.arguments == ["vault", "list", "--json", "--with-expiry"])
        #expect(runner.requests.count == 1)
        #expect(request.standardInput == nil)
        #expect(request.environment == ["PATH": "/usr/bin"])
        #expect(request.workingDirectory.path == "/")
        #expect(request.timeout > 0 && request.stdoutLimit > 0 && request.stderrLimit > 0)
    }

    @Test func olderCLIOnlyRetriesForAnUnknownExpiryFlag() async throws {
        let old = MockRunner { request in
            if request.arguments.contains("--with-expiry") {
                return CommandResult(status: 1, stderr: Data("error: unknown option '--with-expiry'".utf8))
            }
            return CommandResult(status: 0, stdout: Fixtures.listJSON)
        }
        let items = try await client(old).listItems().items
        #expect(items.allSatisfy { $0.expiry == nil })
        #expect(old.requests.map(\.arguments) == [
            ["vault", "list", "--json", "--with-expiry"], ["vault", "list", "--json"]
        ])
        let locked = MockRunner { _ in CommandResult(status: 1, stderr: Data("Vault is locked".utf8)) }
        await #expect(throws: VaultError.cliLocked(detail: "Vault is locked")) {
            try await client(locked).listItems()
        }
        // The second command asks what this CLI can do about its session.
        #expect(locked.requests.map(\.arguments) == [["vault", "list", "--json", "--with-expiry"], ["whoami", "--json"]])
    }

    @Test func expiryTravelsInTheSameStdinPayloadAndNeverAsAnArgument() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.addedJSON) }
        let date = Date(timeIntervalSince1970: 4_102_444_800)
        _ = try await client(runner).add(.login(name: "Sandbox", username: "demo", password: "sample",
                                             url: nil, expiresAt: date))
        let request = try #require(runner.requests.first)
        #expect(runner.requests.count == 1)
        #expect(request.arguments == ["vault", "add", "--stdin", "--json"])
        #expect(!request.environment.values.joined().contains("2100"))
        let input = try #require(request.standardInput)
        let json = try #require(try JSONSerialization.jsonObject(with: input) as? [String: Any])
        let fields = try #require(json["fields"] as? [String: String])
        #expect(fields["expires_at"] == "2100-01-01T00:00:00.000Z")
        #expect(fields["username"] == "demo")
    }

    @Test func addSendsValuesOnlyOverStdin() async throws {
        let secret = "sk_test_synthetic_value"
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.addedJSON) }
        #expect(try await client(runner).add(.api(name: "Stripe", value: secret)) == "itm_new")
        let request = try #require(runner.requests.first)
        #expect(request.arguments == ["vault", "add", "--stdin", "--json"])
        #expect(!request.arguments.joined().contains(secret))
        #expect(!request.environment.values.joined().contains(secret))
        let body = try #require(request.standardInput)
        let json = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(json["kind"] as? String == "api")
        #expect((json["fields"] as? [String: String])?["value"] == secret)
    }

    @Test func invalidInputNeverReachesRunner() async {
        let runner = MockRunner { _ in CommandResult(status: 0) }
        await #expect(throws: VaultError.invalidInput("Enter a name.")) {
            try await client(runner).add(.secret(name: " ", value: "v"))
        }
        #expect(runner.requests.isEmpty)
    }

    @Test func untrustedExecutableNeverRuns() async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.listJSON) }
        let changed = client(runner, verify: { _ throws(ExecutableTrustError) in throw .changedSinceTrusted })
        await #expect(throws: VaultError.untrustedExecutable(.changedSinceTrusted)) { try await changed.listItems() }
        #expect(runner.requests.isEmpty)
    }

    @Test func mapsRunnerFailures() async {
        for (runnerError, expected) in [(CommandRunnerError.timedOut, VaultError.timedOut),
                                        (.outputLimitExceeded, .outputTooLarge), (.launchFailed, .launchFailed)] {
            let runner = MockRunner { _ in throw runnerError }
            await #expect(throws: expected) { try await client(runner).listItems() }
        }
    }

    @Test func listFailureReadsJSONErrorFromStdout() async {
        let runner = MockRunner { _ in
            CommandResult(status: 1, stdout: Data(#"{"error":{"code":"not_logged_in","message":"Not logged in."}}"#.utf8))
        }
        await #expect(throws: VaultError.signedOut(detail: "Not logged in.")) { try await client(runner).listItems() }
    }

    @Test func rejectsUnexpectedOutput() async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data("Vault: 2 items".utf8)) }
        await #expect(throws: VaultError.invalidOutput) { try await client(runner).listItems() }
    }

    @Test func classifiesFailuresAndRedacts() async {
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data("error: unknown command 'vault'".utf8)) == .unsupportedCLI)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data("Not logged in. Run relic login".utf8))
            == .signedOut(detail: "Not logged in. Run relic login"))
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data("Vault is locked".utf8)) == .cliLocked(detail: "Vault is locked"))
        #expect(RelicCLIClient.classifyFailure(status: 3, stderr: Data("request blocked by policy".utf8))
            == .commandFailed(status: 3, detail: "request blocked by policy"))
        #expect(RelicCLIClient.classifyFailure(status: 2, stderr: Data()) == .commandFailed(status: 2, detail: nil))

        let notLoggedIn = Data(#"{"error":{"code":"not_logged_in","message":"Not logged in. Run `relic login` first."}}"#.utf8)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: notLoggedIn)
            == .signedOut(detail: "Not logged in. Run `relic login` first."))
        let noPassword = Data(#"{"error":{"code":"failed","message":"No password set. Run `relic` to open the TUI."}}"#.utf8)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: noPassword)
            == .cliLocked(detail: "No password set. Run `relic` to open the TUI."))
        let invalid = Data(#"{"error":{"code":"invalid_option","message":"Unknown kind."}}"#.utf8)
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: invalid)
            == .commandFailed(status: 1, detail: "Unknown kind."))
        #expect(RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: Fixtures.listJSON)
            == .commandFailed(status: 1, detail: nil))

        let secret = "pw-synthetic-123"
        let runner = MockRunner { _ in CommandResult(status: 1, stderr: Data("invalid password \(secret)".utf8)) }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "invalid password [redacted]")) {
            try await client(runner).add(.login(name: "n", username: "u", password: secret, url: nil))
        }
    }

    @Test func addFailuresHaveACodeAndAnUnclearAnswerIsNotAFailure() async {
        let item = NewCredential.api(name: "Stripe", value: "synthetic-value")
        let locked = MockRunner { _ in CommandResult(status: 1, stdout: ProjectFixtures.error("password_required", "No password set.")) }
        await #expect(throws: VaultError.cliLocked(detail: "No password set.")) { try await client(locked).add(item) }
        for answer in ["", "Added Stripe", #"{"id":"a b"}"#] {
            let runner = MockRunner { _ in CommandResult(status: 0, stdout: Data(answer.utf8)) }
            await #expect(throws: VaultError.outcomeUnknown) { try await client(runner).add(item) }
        }
        let slow = MockRunner { _ in throw CommandRunnerError.timedOut }
        await #expect(throws: VaultError.outcomeUnknown) { try await client(slow).add(item) }
    }

    /// CLI 0.16.1 has this one text for a missing password, a missing item and everything else.
    @Test func theVaultsGeneralTextMeansLockedOnlyForAListOnAnOlderCLI() async {
        let text = "Vault operation failed. Check your login, item ID and encryption keys."
        func runner(whoami: CommandResult) -> MockRunner {
            MockRunner { $0.arguments[0] == "whoami" ? whoami : CommandResult(status: 1, stdout: ProjectFixtures.error("failed", text)) }
        }
        let older = runner(whoami: CommandResult(status: 1, stderr: Data("Error: unknown option '--json'".utf8)))
        await #expect(throws: VaultError.cliLocked(detail: "The Relic CLI couldn't open your vault. Run `relic` in Terminal and enter your master password, then reload.")) {
            try await client(older).listItems()
        }
        let general = VaultError.commandFailed(status: 1, detail: text)
        await #expect(throws: general) { try await client(older).showItem("itm_a1") }
        await #expect(throws: general) { try await client(older).add(.api(name: "n", value: "v")) }
        let newer = runner(whoami: CommandResult(status: 0, stdout: Data(#"{"id":"u","name":"A","email":"a@example.com","plan":"Pro","canWrite":true}"#.utf8)))
        await #expect(throws: general) { try await client(newer).listItems() }
    }

    @Test func showUsesFixedArgumentsAndNoStdin() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.showJSON) }
        let detail = try await client(runner).showItem("itm_a1")
        #expect(detail.id == "itm_a1")
        #expect(runner.requests.count == 1)
        let request = try #require(runner.requests.first)
        #expect(request.executableURL.path == Fixtures.executable.resolvedPath)
        #expect(request.arguments == ["vault", "show", "--json", "--", "itm_a1"])
        #expect(request.standardInput == nil)
        #expect(request.environment == ["PATH": "/usr/bin"])
        #expect(request.timeout == 20)
        #expect(request.stdoutLimit == 256 * 1024)
    }

    @Test(arguments: ["", "has space", "a/b", "a;b", "-h", "--json", String(repeating: "a", count: 129)])
    func showNeverLaunchesForAnInvalidReference(_ id: String) async {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.showJSON) }
        await #expect(throws: VaultError.invalidInput("That isn't a valid item reference.")) {
            _ = try await client(runner).showItem(id)
        }
        #expect(runner.requests.isEmpty)
    }

    @Test func showReportsFailuresAndUnexpectedOutput() async {
        let signedOut = MockRunner { _ in
            CommandResult(status: 1, stdout: Data(#"{"error":{"code":"not_logged_in","message":"Not logged in."}}"#.utf8))
        }
        await #expect(throws: VaultError.signedOut(detail: "Not logged in.")) {
            _ = try await client(signedOut).showItem("itm_a1")
        }
        let otherItem = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.showJSON) }
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await client(otherItem).showItem("itm_b2")
        }
    }
}

@MainActor
@Suite("Vault store")
struct VaultStoreTests {
    private func makeStore(client: MockVaultClient?, auth: MockAuthenticator = MockAuthenticator(),
                           requireAuth: Bool = true, clock: TestClock = TestClock()) -> VaultStore {
        VaultStore(makeClient: { client }, authenticator: auth, requiresAuthentication: { requireAuth },
                   now: { clock.now })
    }

    @Test func startsInSetupOrLocked() {
        #expect(makeStore(client: nil).phase == .needsSetup(nil))
        #expect(makeStore(client: MockVaultClient()).phase == .locked(nil))
    }

    @Test func unlockAuthenticatesThenLoads() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        let auth = MockAuthenticator()
        let store = makeStore(client: client, auth: auth)
        await store.unlock()
        #expect(auth.calls == 1)
        #expect(store.isUnlocked)
        #expect(store.phase == .ready)
        #expect(store.items.map(\.id) == ["1"])
        #expect(store.lastRefreshed != nil)
    }

    @Test func failedAuthenticationStaysLockedWithoutRunningCLI() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        let store = makeStore(client: client, auth: MockAuthenticator(error: .authenticationCancelled))
        await store.unlock()
        #expect(!store.isUnlocked)
        #expect(store.phase == .locked(.authenticationCancelled))
        #expect(await client.listCalls == 0)
    }

    @Test func authenticationCanBeDisabled() async {
        let auth = MockAuthenticator(error: .authenticationFailed)
        let store = makeStore(client: MockVaultClient(), auth: auth, requireAuth: false)
        await store.unlock()
        #expect(auth.calls == 0)
        #expect(store.phase == .ready)
        #expect(store.items.isEmpty)
    }

    @Test func loadFailuresAndUntrustedExecutable() async {
        let failing = makeStore(client: MockVaultClient(listError: .signedOut(detail: nil)))
        await failing.unlock()
        #expect(failing.phase == .failed(.signedOut(detail: nil)))
        #expect(failing.items.isEmpty)

        let untrusted = makeStore(client: MockVaultClient(listError: .untrustedExecutable(.changedSinceTrusted)))
        await untrusted.unlock()
        #expect(untrusted.phase == .needsSetup(.untrustedExecutable(.changedSinceTrusted)))
    }

    @Test func lockDuringLoadDiscardsLateResults() async throws {
        let client = MockVaultClient(items: [Fixtures.item("1", "Late")])
        let store = makeStore(client: client, requireAuth: false)
        await client.holdNext()
        let unlocking = Task { await store.unlock() }
        while await !client.isHolding { await Task.yield() }
        #expect(store.phase == .loading)
        store.lock()
        await client.release()
        await unlocking.value
        #expect(store.phase == .locked(nil))
        #expect(store.items.isEmpty)
        #expect(!store.isUnlocked)
    }

    @Test func lockClearsMetadataAndBumpsCounter() async {
        let store = makeStore(client: MockVaultClient(items: [Fixtures.item("1", "One")]), requireAuth: false)
        await store.unlock()
        let before = store.lockCount
        store.lock()
        #expect(store.items.isEmpty)
        #expect(store.lastRefreshed == nil)
        #expect(store.lockCount == before + 1)
        #expect(store.phase == .locked(nil))
    }

    @Test func autoLocksAfterIdleTimeout() async {
        let clock = TestClock()
        let store = makeStore(client: MockVaultClient(), requireAuth: false, clock: clock)
        await store.unlock()
        clock.advance(200)
        store.autoLockIfIdle(timeout: 300)
        #expect(store.isUnlocked)
        store.noteActivity()
        clock.advance(299)
        store.autoLockIfIdle(timeout: 300)
        #expect(store.isUnlocked)
        clock.advance(1)
        store.autoLockIfIdle(timeout: 300)
        #expect(!store.isUnlocked)
    }

    @Test func addRequiresUnlockThenReloads() async throws {
        let client = MockVaultClient()
        let store = makeStore(client: client, requireAuth: false)
        await #expect(throws: VaultError.locked) { try await store.add(.secret(name: "n", value: "v")) }

        await store.unlock()
        await client.setItems([Fixtures.item("new", "Webhook", kind: "secret")])
        #expect(try await store.add(.secret(name: "  Webhook ", value: "synthetic")) == "new")
        #expect(await client.added == [.secret(name: "Webhook", value: "synthetic")])
        #expect(store.items.map(\.id) == ["new"])
        #expect(!store.isSaving)
    }

    @Test func addSurfacesCLIErrors() async {
        let client = MockVaultClient()
        await client.setAddError(.cliLocked(detail: nil))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await #expect(throws: VaultError.cliLocked(detail: nil)) { try await store.add(.api(name: "n", value: "v")) }
        #expect(!store.isSaving)
        #expect(store.phase == .ready)
    }

    @Test func anUnclearAddLoadsTheListAgain() async {
        let client = MockVaultClient()
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await client.setAddError(.outcomeUnknown)
        await client.setItems([Fixtures.item("new", "Webhook")])
        await #expect(throws: VaultError.outcomeUnknown) { try await store.add(.api(name: "Webhook", value: "v")) }
        #expect(store.items.map(\.id) == ["new"])
        #expect(!store.isSaving)
    }

    @Test func countsTheItemsThatWereLeftOut() async {
        let client = MockVaultClient()
        await client.setItems([Fixtures.item("1", "One")], omitted: 3)
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        #expect(store.omitted == 3)
        await client.setListError(.timedOut)
        await store.reload()
        #expect(store.omitted == 0)
        await client.setItems([], omitted: 2)
        await store.reload()
        store.lock()
        #expect(store.omitted == 0)
    }

    // MARK: Item detail

    @Test func detailLoadsOncePerRevision() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetail(Fixtures.detail("1"))
        let store = makeStore(client: client, requireAuth: false)

        await store.loadDetail(for: "1")
        #expect(store.details.isEmpty)

        await store.unlock()
        await store.loadDetail(for: "missing")
        #expect(await client.showCalls.isEmpty)

        await store.loadDetail(for: "1")
        await store.loadDetail(for: "1")
        #expect(store.details["1"] == .loaded(Fixtures.detail("1")))
        #expect(await client.showCalls == ["1"])
    }

    @Test func detailIsNotRequestedTwiceWhileLoading() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetail(Fixtures.detail("1"))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await client.holdNextDetail()
        let loading = Task { await store.loadDetail(for: "1") }
        while await !client.isHolding { await Task.yield() }
        #expect(store.details["1"] == .loading)
        await store.loadDetail(for: "1")
        #expect(await client.showCalls == ["1"])
        await client.release()
        await loading.value
        #expect(store.details["1"] == .loaded(Fixtures.detail("1")))
    }

    @Test func detailFailureCanBeRetried() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetailError(.timedOut, for: "1")
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await store.loadDetail(for: "1")
        #expect(store.details["1"] == .failed(.timedOut))
        #expect(store.phase == .ready)

        await client.setDetail(Fixtures.detail("1"))
        await store.loadDetail(for: "1")
        #expect(store.details["1"] == .loaded(Fixtures.detail("1")))
    }

    @Test func lockClearsDetailsAndDiscardsLateOnes() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One"), Fixtures.item("2", "Two")])
        await client.setDetail(Fixtures.detail("1"))
        await client.setDetail(Fixtures.detail("2"))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await store.loadDetail(for: "1")
        await client.holdNextDetail()
        let loading = Task { await store.loadDetail(for: "2") }
        while await !client.isHolding { await Task.yield() }
        store.lock()
        #expect(store.details.isEmpty)
        await client.release()
        await loading.value
        #expect(store.details.isEmpty)
    }

    @Test func reloadDropsDetailsOfChangedAndMissingItems() async {
        let client = MockVaultClient(items: [
            Fixtures.item("same", "Same"), Fixtures.item("edited", "Edited"), Fixtures.item("gone", "Gone"),
        ])
        for id in ["same", "edited", "gone"] { await client.setDetail(Fixtures.detail(id)) }
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        for id in ["same", "edited", "gone"] { await store.loadDetail(for: id) }
        #expect(store.details.count == 3)

        await client.setItems([Fixtures.item("same", "Same"), Fixtures.item("edited", "Edited", revision: 2)])
        await store.reload()
        let kept: [String: VaultStore.DetailState] = ["same": .loaded(Fixtures.detail("same"))]
        #expect(store.details == kept)

        await client.setDetail(Fixtures.detail("edited", revision: 2))
        await store.loadDetail(for: "edited")
        #expect(store.details["edited"] == .loaded(Fixtures.detail("edited", revision: 2)))
    }

    @Test func failedReloadClearsDetails() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetail(Fixtures.detail("1"))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await store.loadDetail(for: "1")
        #expect(store.details.count == 1)

        await client.setListError(.timedOut)
        await store.reload()
        #expect(store.phase == .failed(.timedOut))
        #expect(store.details.isEmpty)
    }

    @Test func detailNewerThanTheListIsKept() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetail(Fixtures.detail("1", revision: 2))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await store.loadDetail(for: "1")
        await store.loadDetail(for: "1")
        #expect(await client.showCalls == ["1"])

        await client.setItems([Fixtures.item("1", "One", revision: 2)])
        await store.reload()
        #expect(store.details["1"] == .loaded(Fixtures.detail("1", revision: 2)))
    }

    @Test func reloadDuringADetailRequestNeverLeavesTheOldRevision() async {
        let client = MockVaultClient(items: [Fixtures.item("1", "One")])
        await client.setDetail(Fixtures.detail("1"))
        let store = makeStore(client: client, requireAuth: false)
        await store.unlock()
        await client.holdNextDetail()
        let loading = Task { await store.loadDetail(for: "1") }
        while await !client.isHolding { await Task.yield() }
        await client.setItems([Fixtures.item("1", "One", revision: 2)])
        await client.setDetail(Fixtures.detail("1", revision: 2))
        await store.reload()
        await client.release()
        await loading.value
        #expect(store.details["1"] == .loaded(Fixtures.detail("1", revision: 2)))
    }
}
