import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Relic CLI client")
struct RelicCLIClientTests {
    private func client(_ runner: MockRunner,
                        verify: @escaping @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable = { $0 }) -> RelicCLIClient {
        RelicCLIClient(trusted: Fixtures.executable, verify: verify, runner: runner,
                       environment: { _ in ["PATH": "/usr/bin"] })
    }

    @Test func listUsesFixedArgumentsAndNoStdin() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0, stdout: Fixtures.listJSON) }
        let items = try await client(runner).listItems()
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
        let items = try await client(old).listItems()
        #expect(items.allSatisfy { $0.expiry == nil })
        #expect(old.requests.map(\.arguments) == [
            ["vault", "list", "--json", "--with-expiry"], ["vault", "list", "--json"]
        ])
        let locked = MockRunner { _ in CommandResult(status: 1, stderr: Data("Vault is locked".utf8)) }
        await #expect(throws: VaultError.cliLocked(detail: "Vault is locked")) {
            try await client(locked).listItems()
        }
        #expect(locked.requests.count == 1)
    }

    @Test func expiryTravelsInTheSameStdinPayloadAndNeverAsAnArgument() async throws {
        let runner = MockRunner { _ in CommandResult(status: 0) }
        let date = Date(timeIntervalSince1970: 4_102_444_800)
        try await client(runner).add(.login(name: "Sandbox", username: "demo", password: "sample",
                                             url: nil, expiresAt: date))
        let request = try #require(runner.requests.first)
        #expect(runner.requests.count == 1)
        #expect(request.arguments == ["vault", "add", "--stdin"])
        #expect(!request.environment.values.joined().contains("2100"))
        let input = try #require(request.standardInput)
        let json = try #require(try JSONSerialization.jsonObject(with: input) as? [String: Any])
        let fields = try #require(json["fields"] as? [String: String])
        #expect(fields["expires_at"] == "2100-01-01T00:00:00.000Z")
        #expect(fields["username"] == "demo")
    }

    @Test func addSendsValuesOnlyOverStdin() async throws {
        let secret = "sk_test_synthetic_value"
        let runner = MockRunner { _ in CommandResult(status: 0) }
        try await client(runner).add(.api(name: "Stripe", value: secret))
        let request = try #require(runner.requests.first)
        #expect(request.arguments == ["vault", "add", "--stdin"])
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
        try await store.add(.secret(name: "  Webhook ", value: "synthetic"))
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
}
