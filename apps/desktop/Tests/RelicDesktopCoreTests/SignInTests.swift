import Foundation
import Observation
import Testing
@testable import RelicDesktopCore

private func client(_ command: MockCommand = MockCommand([]), runner: MockRunner = MockRunner { _ in CommandResult(status: 0) },
                    limits: RelicCLIClient.Limits = .init(), support: SessionSupport = SessionSupport()) -> RelicCLIClient {
    RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, streamer: command,
                   environment: { _ in ["PATH": "/usr/bin"] }, limits: limits, support: CLIOptionSupport(), sessionSupport: support)
}

private func result(_ json: String, status: Int32 = 0) -> CommandResult {
    CommandResult(status: status, stdout: Data(json.utf8))
}

private func refusal(_ code: String, _ message: String) -> CommandResult {
    CommandResult(status: 1, stdout: ProjectFixtures.error(code, message))
}

/// The line that `login --json` prints first.
private func pending(code: String = "WDJB-MJHT", page: String = "https://withrelic.com/oauth/authorize?user_code=WDJB-MJHT",
                     expiresAt: Date = Date().addingTimeInterval(1800)) -> String {
    let time = expiresAt.ISO8601Format(.init(includingFractionalSeconds: true))
    return #"{"status":"pending","userCode":"\#(code)","verificationUri":"https://withrelic.com/oauth/authorize","verificationUriComplete":"\#(page)","expiresAt":"\#(time)"}"#
}

private let loggedIn = #"{"status":"logged_in"}"#

private func failure(_ code: String, _ message: String) -> String {
    #"{"error":{"code":"\#(code)","message":"\#(message)"}}"#
}

@Suite("Signing in through the CLI")
struct SignInClientTests {
    /// The codes that came, and how it ended. Nil is signed in.
    private func signIn(_ client: RelicCLIClient) async -> (codes: [SignInCode], error: VaultError?) {
        var codes: [SignInCode] = []
        do {
            for try await code in client.signIn() { codes.append(code) }
            return (codes, nil)
        } catch let error as VaultError {
            return (codes, error)
        } catch {
            Issue.record("threw \(error)")
            return (codes, nil)
        }
    }

    @Test func givesTheCodeAndEndsWhenSignedIn() async throws {
        let command = MockCommand([pending(), loggedIn])
        let answer = await signIn(client(command))
        #expect(answer.error == nil)
        let code = try #require(answer.codes.first)
        #expect(answer.codes.count == 1)
        #expect(code.userCode == "WDJB-MJHT")
        #expect(code.page.absoluteString == "https://withrelic.com/oauth/authorize?user_code=WDJB-MJHT")
        #expect(abs(code.expiresAt.timeIntervalSinceNow - 1800) < 30)
        let request = try #require(command.requests.first)
        #expect(command.requests.count == 1)
        #expect(request.arguments == ["login", "--json"])
        #expect(request.standardInput == nil)
        #expect(request.environment == ["PATH": "/usr/bin"])
        #expect(request.executableURL.path == Fixtures.executable.resolvedPath)
        // The server's code lives 30 minutes.
        #expect(request.timeout > 1800 + 15)
        #expect(!command.wasCancelled)
    }

    @Test func aSessionThatTheServerAcceptsNeedsNoCode() async {
        let answer = await signIn(client(MockCommand([loggedIn])))
        #expect(answer.codes.isEmpty)
        #expect(answer.error == nil)
    }

    @Test(arguments: [
        ("login_denied", "Authorization denied", VaultError.signInDenied),
        ("login_expired", "The code expired. Run `relic login` again.", .signInExpired),
        ("network", "Couldn't reach Relic.", .network(detail: "Couldn't reach Relic.")),
        ("rate_limited", "Slow down.", .rateLimited(retryAfterSeconds: 0)),
        ("failed", "Couldn't log in.", .commandFailed(status: 1, detail: "Couldn't log in.")),
    ])
    func namesWhyItFailed(_ code: String, _ message: String, _ error: VaultError) async {
        for lines in [[pending(), failure(code, message)], [failure(code, message)]] {
            let support = SessionSupport()
            support.record(answersWhoami: true, Fixtures.executable)
            let client = client(MockCommand(lines, status: 1), support: support)
            #expect(await signIn(client).error == error)
            #expect(client.canOffer(.signIn))
        }
    }

    @Test func theTwoNewErrorsHaveTheirWords() {
        #expect(VaultError.signInDenied.title == "Sign-in denied")
        #expect(VaultError.signInDenied.brief == "The sign-in was denied in the browser.")
        #expect(VaultError.signInExpired.title == "Code expired")
        #expect(VaultError.signInExpired.brief == "The code expired. Sign in again.")
        for error in [VaultError.signInDenied, .signInExpired] {
            #expect(!error.isAboutSession)
            #expect(!error.leavesListsInDoubt)
            #expect(!error.saysListsAreOld)
        }
    }

    @Test(arguments: [
        "http://withrelic.com/oauth", "https://withrelic.com.example/oauth", "https://notwithrelic.com/oauth",
        "https://www.withrelic.com/oauth", "https://withrelic.com:8443/oauth", "https://someone@withrelic.com/oauth",
        "https://withrelic.com@example.com/oauth", "https://user:pass@withrelic.com/oauth",
        #"https://withrelic.com\\@example.com/oauth"#, "https://withrelic.co/oauth", "https://withrelіc.com/oauth",
        "javascript:alert(1)", "file:///etc/hosts", "withrelic.com/oauth", "",
    ])
    func opensOnlyRelicsOwnPage(_ page: String) async {
        let command = MockCommand([pending(page: page)], waits: true)
        let answer = await signIn(client(command))
        #expect(answer.codes.isEmpty)
        #expect(answer.error == .invalidOutput)
        #expect(command.wasCancelled)
    }

    @Test func aTestCanHaveItsOwnPage() async throws {
        let client = RelicCLIClient(
            trusted: Fixtures.executable, verify: { $0 }, streamer: MockCommand([pending(page: "http://127.0.0.1:9/x"), loggedIn]),
            signInPage: { $0.hasPrefix("http://127.0.0.1:9/") ? URL(string: $0) : nil }, environment: { _ in [:] },
            sessionSupport: SessionSupport())
        let answer = await signIn(client)
        #expect(answer.error == nil)
        #expect(answer.codes.map(\.page.absoluteString) == ["http://127.0.0.1:9/x"])
    }

    @Test func aFirstLineThatIsWrongEndsTheChild() async {
        let missing = #"{"status":"pending","userCode":"WDJB-MJHT"}"#
        let badDate = pending().replacing(#/"expiresAt":"[^"]*"/#, with: #""expiresAt":"tomorrow""#)
        for line in [pending(code: "ABC"), pending(code: "wdjb-mjht"), pending(code: "WDJB MJHT"), pending(code: "ABCDEFGH-IJKLMNOP"),
                     pending(code: "WDJB-MJHT\\n"), pending(expiresAt: Date().addingTimeInterval(-1)), missing, badDate,
                     "Open this page", "[]", "7", #"{"status":"started"}"#, #"{"state":"pending"}"#,
                     pending() + String(repeating: " ", count: 4096)] {
            let command = MockCommand([line], waits: true)
            let answer = await signIn(client(command))
            #expect(answer.codes.isEmpty, "\(line)")
            #expect(answer.error == .invalidOutput, "\(line)")
            #expect(command.wasCancelled, "\(line)")
        }
    }

    @Test func aLaterLineThatIsWrongEndsTheChild() async {
        for lines in [[pending(), pending()], [pending(), "approved"], [pending(), ""], [pending(), #"{"status":"slow"}"#],
                      [pending(), loggedIn, loggedIn], [loggedIn, pending()], [pending(), failure("failed", "x"), loggedIn]] {
            let command = MockCommand(lines, waits: true)
            #expect(await signIn(client(command)).error == .invalidOutput, "\(lines)")
            #expect(command.wasCancelled)
        }
        #expect(await signIn(client(MockCommand([], error: .outputLimitExceeded))).error == .outputTooLarge)
        // An error document and a success don't go together.
        #expect(await signIn(client(MockCommand([failure("failed", "x")], status: 0))).error == .invalidOutput)
    }

    @Test func anEndWithoutAnAnswerIsAFailure() async {
        let noted = MockCommand([pending()], status: 2, stderr: "\u{1B}[31mIt broke\u{1B}[0m\n")
        let answer = await signIn(client(noted))
        #expect(answer.codes.count == 1)
        #expect(answer.error == .commandFailed(status: 2, detail: "It broke"))
        #expect(await signIn(client(MockCommand([], status: 9))).error == .commandFailed(status: 9, detail: nil))
        #expect(await signIn(client(MockCommand([loggedIn], status: 1, stderr: "Late."))).error == .commandFailed(status: 1, detail: "Late."))
    }

    @Test func theRunnersErrorsKeepTheirNames() async {
        #expect(await signIn(client(MockCommand([pending()], error: .timedOut))).error == .timedOut)
        #expect(await signIn(client(MockCommand([], startError: .launchFailed))).error == .launchFailed)
        let changed = RelicCLIClient(trusted: Fixtures.executable, verify: { _ throws(ExecutableTrustError) in throw .changedSinceTrusted },
                                     streamer: MockCommand([loggedIn]))
        #expect(await signIn(changed).error == .untrustedExecutable(.changedSinceTrusted))
    }

    @Test func theAppHasItsOwnLimits() async {
        var limits = RelicCLIClient.Limits()
        // A tenth of a second from now, with a code that is good for long: one that expired while a slow
        // machine read it would be a wrong line, and not this limit.
        limits.signInGrace = 0.1 - 1800
        let unanswered = MockCommand([pending()], waits: true)
        let answer = await signIn(client(unanswered, limits: limits))
        #expect(answer.codes.count == 1)
        #expect(answer.error == .signInExpired)
        #expect(unanswered.wasCancelled)

        // Before there is a code, and after the last document.
        limits.overheadTimeout = 0.1
        limits.requestTimeout = 0.05
        for lines in [[], [loggedIn]] {
            let silent = MockCommand(lines, waits: true)
            #expect(await signIn(client(silent, limits: limits)).error == .timedOut)
            #expect(silent.wasCancelled)
        }
    }

    @Test func anOlderCLIIsNotAskedAgain() async {
        let text = "Unknown option --json. Run `relic login --help` for usage."
        let printed = String(decoding: ProjectFixtures.error("invalid_option", text), as: UTF8.self)
        let commands = [
            MockCommand([], status: 1, stderr: "× \(text)\n"), MockCommand([""], status: 1, stderr: "error: unknown option '--json'\n"),
            MockCommand([failure("invalid_option", text)], status: 1),
            MockCommand(["{", #"  "error": {"#, #"    "code": "invalid_option","#, #"    "message": "\#(text)""#, "  }", "}"], status: 1),
            MockCommand(printed.components(separatedBy: "\n"), status: 1),
        ]
        for command in commands {
            let support = SessionSupport()
            support.record(answersWhoami: true, Fixtures.executable)
            let client = client(command, support: support)
            #expect(client.canOffer(.signIn))
            #expect(await signIn(client).error == .unsupportedCLI)
            #expect(!client.canOffer(.signIn))
            #expect(client.canOffer(.unlock))
        }
    }

    @Test func endingTheReaderEndsTheChild() async {
        let command = MockCommand([pending()], waits: true)
        let client = client(command)
        let (codes, seen) = AsyncStream<SignInCode>.makeStream()
        let reader = Task {
            for try await code in client.signIn() { seen.yield(code) }
        }
        for await _ in codes { break }
        #expect(!command.wasCancelled)
        reader.cancel()
        for _ in 0..<3000 where !command.wasCancelled { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(command.wasCancelled)
        await #expect(throws: Never.self) { try await reader.value }
    }
}

@Suite("The first master password")
struct FirstPasswordClientTests {
    private static let typed = "Synthetic \"Passw0rd\"!"

    @Test func goesOverStdinOnly() async throws {
        let runner = MockRunner { _ in result(#"{"status":"created"}"#) }
        try await client(runner: runner).createPassword(SecretValue(Self.typed))
        let request = try #require(runner.requests.first)
        #expect(runner.requests.count == 1)
        #expect(request.arguments == ["password", "set", "--stdin", "--json"])
        #expect(request.timeout == 105)
        #expect(try JSONDecoder().decode([String: String].self, from: request.standardInput ?? Data()) == ["password": Self.typed])
        #expect(!request.environment.values.joined().contains("Synthetic"))
        await #expect(throws: VaultError.invalidInput("Enter your master password.")) {
            try await client(runner: runner).createPassword(SecretValue(""))
        }
        #expect(runner.requests.count == 1)
    }

    @Test func onlyAClearAnswerIsASuccess() async {
        for answer in [result(#"{"status":"changed"}"#), result("{}"), result(""), CommandResult(status: 9)] {
            await #expect(throws: VaultError.outcomeUnknown) {
                try await client(runner: MockRunner { _ in answer }).createPassword(SecretValue(Self.typed))
            }
        }
        for error in [CommandRunnerError.timedOut, .outputLimitExceeded] {
            await #expect(throws: VaultError.outcomeUnknown) {
                try await client(runner: MockRunner { _ in throw error }).createPassword(SecretValue(Self.typed))
            }
        }
    }

    @Test(arguments: [
        ("invalid_option", "Password does not meet requirements: One number",
         VaultError.invalidInput("Password does not meet requirements: One number")),
        ("keys_exist", "This account already has encryption keys. Run `relic password unlock` to save its master password on this device.",
         .cliLocked(detail: "This account has a master password already. Enter it to unlock.")),
        ("not_logged_in", "Not logged in.", .signedOut(detail: "Not logged in.")),
        ("network", "Couldn't reach Relic.", .network(detail: "Couldn't reach Relic.")),
        ("failed", "The signed-in account changed. Run `relic password set` again.",
         .commandFailed(status: 1, detail: "The signed-in account changed. Run `relic password set` again.")),
    ])
    func namesWhyItFailed(_ code: String, _ message: String, _ error: VaultError) async {
        let runner = MockRunner { _ in refusal(code, message) }
        await #expect(throws: error) { try await client(runner: runner).createPassword(SecretValue(Self.typed)) }
        #expect(runner.requests.first?.arguments[1] == "set")
        #expect(runner.requests.count { $0.arguments[0] == "password" } == 1)
    }

    @Test func aPasswordThatWasNotSavedIsSavedByUnlocking() async throws {
        let notSaved = refusal("password_not_saved", "Encryption keys created, but the password couldn't be saved on this device. Run `relic password unlock` to save it.")
        let saves = MockRunner { request in request.arguments[1] == "set" ? notSaved : result(#"{"status":"unlocked"}"#) }
        try await client(runner: saves).createPassword(SecretValue(Self.typed))
        #expect(saves.requests.map(\.arguments) == [["password", "set", "--stdin", "--json"], ["password", "unlock", "--stdin", "--json"]])
        #expect(saves.requests[0].standardInput == saves.requests[1].standardInput)

        let support = SessionSupport()
        support.record(answersWhoami: true, Fixtures.executable)
        for second in [refusal("failed", "Could not save the password on this device."), refusal("network", "Couldn't reach Relic.")] {
            let fails = MockRunner { request in request.arguments[1] == "set" ? notSaved : second }
            await #expect(throws: VaultError.cliLocked(detail: "Your master password is set, but this Mac couldn’t save it. Enter it to unlock.")) {
                try await client(runner: fails, support: support).createPassword(SecretValue(Self.typed))
            }
        }
        #expect(client(support: support).canOffer(.createPassword))
    }

    @Test func anOlderCLIIsNotAskedAgain() async {
        for answer in [
            refusal("invalid_option", "Unexpected argument. A password is never taken as an argument: use the prompt or stdin. Run `relic password --help` for usage."),
            refusal("invalid_option", "Unknown command. Run `relic password --help` to see the commands."),
            refusal("invalid_option", "Unknown option."),
            CommandResult(status: 1, stderr: Data("error: unknown command 'set'".utf8)),
        ] {
            let support = SessionSupport()
            support.record(answersWhoami: true, Fixtures.executable)
            let client = client(runner: MockRunner { _ in answer }, support: support)
            #expect(client.canOffer(.createPassword))
            await #expect(throws: VaultError.unsupportedCLI) { try await client.createPassword(SecretValue(Self.typed)) }
            #expect(!client.canOffer(.createPassword))
            #expect(client.canOffer(.unlock))
            #expect(client.canOffer(.signIn))
        }
        #expect(!client().canOffer(.createPassword))
    }

    @Test func aTypedPasswordIsInNoError() async {
        let typed = "Synthetic-Passw0rd"
        for code in ["failed", "invalid_option", "not_logged_in", "network", "keys_exist", "password_not_saved", "other"] {
            let runner = MockRunner { _ in refusal(code, "Refused \(typed) here.") }
            do {
                try await client(runner: runner).createPassword(SecretValue(typed))
                Issue.record("did not throw")
            } catch {
                #expect(!"\(error)".contains(typed))
                #expect(!((error as? VaultError)?.message.contains(typed) ?? true))
            }
        }
    }

    @Test func theInputIsOverwrittenInPlace() async {
        var buffer = Data("{\"password\":\"synthetic, long enough for the heap\"}".utf8)
        let count = buffer.count
        let place = buffer.withUnsafeBytes { $0.baseAddress }
        await #expect(throws: VaultError.busy) {
            try await RelicCLIClient.overwriting(&buffer) { input in
                #expect(input.count == count)
                throw VaultError.busy
            }
        }
        #expect(buffer == Data(count: count))
        #expect(buffer.withUnsafeBytes { $0.baseAddress } == place)
    }
}

@Suite("The CLI's telemetry setting")
struct TelemetryClientTests {
    @Test func readsAndWritesTheSavedChoice() async throws {
        let runner = MockRunner { request in result("{\n  \"enabled\": \(request.arguments[1] == "enable")\n}\n") }
        let client = client(runner: runner)
        #expect(try await !client.sendsTelemetry())
        try await client.setTelemetry(true)
        try await client.setTelemetry(false)
        #expect(runner.requests.map(\.arguments) == [
            ["telemetry", "status", "--json"], ["telemetry", "enable", "--json"], ["telemetry", "disable", "--json"],
        ])
        #expect(runner.requests.allSatisfy { $0.standardInput == nil && $0.timeout == 15 })
        #expect(try await answering(#"{"enabled":true}"#).sendsTelemetry())
    }

    private func answering(_ json: String) -> RelicCLIClient {
        client(runner: MockRunner { _ in result(json) })
    }

    @Test func anotherAnswerIsNoSuccess() async {
        await #expect(throws: VaultError.outcomeUnknown) { try await answering(#"{"enabled":false}"#).setTelemetry(true) }
        await #expect(throws: VaultError.outcomeUnknown) { try await answering("{}").setTelemetry(false) }
        await #expect(throws: VaultError.invalidOutput) { _ = try await answering(#"{"enabled":"yes"}"#).sendsTelemetry() }
        let unsaved = MockRunner { _ in refusal("failed", "Couldn't save the telemetry setting.") }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Couldn't save the telemetry setting.")) {
            try await client(runner: unsaved).setTelemetry(true)
        }
        let old = MockRunner { _ in CommandResult(status: 1, stderr: Data("× Unknown option --json. Run `relic telemetry status --help` for usage.".utf8)) }
        let older = client(runner: old)
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await older.sendsTelemetry() }
        await #expect(throws: VaultError.unsupportedCLI) { try await older.setTelemetry(false) }
    }
}

@MainActor
@Suite("Vault store: signing in")
struct SignInStoreTests {
    private static let waiting = VaultStore.SignInState.waiting(SignInScript.code)

    @MainActor private final class Pages {
        var opened: [URL] = []
    }

    private func signedOut(_ client: MockVaultClient = MockVaultClient(listError: .signedOut(detail: nil))) async
        -> (VaultStore, MockVaultClient, Pages) {
        let clock = TestClock(), pages = Pages()
        let store = VaultStore(makeClient: { client }, authenticator: MockAuthenticator(), requiresAuthentication: { false }, now: { clock.now })
        store.openPage = { pages.opened.append($0) }
        await store.unlock()
        return (store, client, pages)
    }

    /// Waits for the store's own task.
    private func until(_ isDone: @MainActor () async -> Bool) async {
        for _ in 0..<100_000 {
            if await isDone() { return }
            await Task.yield()
        }
        Issue.record("it never came")
    }

    @Test func signsInAndLoadsTheList() async {
        let (store, client, pages) = await signedOut()
        #expect(store.phase == .failed(.signedOut(detail: nil)))
        #expect(store.signIn == .idle)
        store.startSignIn()
        #expect(store.signIn == .starting)
        store.startSignIn()
        client.signIns.yield()
        await until { store.signIn == Self.waiting }
        #expect(pages.opened == [SignInScript.code.page])
        store.startSignIn()
        #expect(client.signIns.started == 1)
        #expect(await client.listCalls == 1)
        await client.setListError(.cliLocked(detail: nil))
        client.signIns.finish()
        await until { store.phase == .failed(.cliLocked(detail: nil)) }
        #expect(store.signIn == .idle)
        #expect(await client.listCalls == 2)
        #expect(pages.opened.count == 1)
        #expect(client.signIns.ended == 0)
    }

    @Test func theStackStaysWhileTheListIsAsked() async {
        let (store, client, _) = await signedOut()
        store.startSignIn()
        client.signIns.yield()
        await until { store.signIn == Self.waiting }
        await client.setListError(.cliLocked(detail: nil))
        await client.holdNext()
        client.signIns.finish()
        await until { await client.isHolding }
        // Not `.loading`: the lists would show for a moment before the master password is asked for.
        #expect(store.signIn == .finishing)
        #expect(store.phase == .failed(.signedOut(detail: nil)))
        store.startSignIn()
        #expect(client.signIns.started == 1)
        await client.release()
        await until { store.phase == .failed(.cliLocked(detail: nil)) }
        #expect(store.signIn == .idle)

        // A list that still finds no session ends the sign-in too, and another one can start.
        let (again, second, _) = await signedOut()
        again.startSignIn()
        await second.holdNext()
        second.signIns.finish()
        await until { await second.isHolding }
        #expect(again.signIn == .finishing)
        await second.release()
        await until { again.signIn == .idle }
        #expect(again.phase == .failed(.signedOut(detail: nil)))
        again.startSignIn()
        #expect(second.signIns.started == 2)

        // A lock while the list is asked drops its answer.
        let (locked, third, _) = await signedOut()
        await third.setItems([Fixtures.item("1", "One")])
        locked.startSignIn()
        await third.holdNext()
        third.signIns.finish()
        await until { await third.isHolding }
        locked.lock()
        #expect(locked.signIn == .idle)
        await third.release()
        for _ in 0..<1_000 { await Task.yield() }
        #expect(locked.phase == .locked(nil))
        #expect(locked.items.isEmpty)
        #expect(locked.signIn == .idle)
    }

    @Test func aSessionThatWasThereOpensNoPage() async {
        let (store, client, pages) = await signedOut()
        await client.setItems([Fixtures.item("1", "One")])
        store.startSignIn()
        client.signIns.finish()
        await until { store.phase == .ready }
        #expect(store.signIn == .idle)
        #expect(pages.opened.isEmpty)
    }

    @Test func startsOnlyWhenSignedOut() async {
        let locked = MockVaultClient(listError: .signedOut(detail: nil))
        let store = VaultStore(makeClient: { locked }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        store.startSignIn()
        #expect(store.signIn == .idle)
        await store.unlock()
        locked.steps.isOn = false
        store.startSignIn()
        #expect(store.signIn == .idle)
        #expect(locked.signIns.started == 0)

        for error in [VaultError.cliLocked(detail: nil), .noKeys(detail: nil), .network(detail: nil)] {
            let (store, client, _) = await signedOut(MockVaultClient(listError: error))
            store.startSignIn()
            #expect(store.signIn == .idle)
            #expect(client.signIns.started == 0)
        }
        let (ready, client, _) = await signedOut(MockVaultClient())
        #expect(ready.phase == .ready)
        ready.startSignIn()
        #expect(client.signIns.started == 0)

        let (loading, second, _) = await signedOut()
        await second.holdNext()
        let load = Task { await loading.reload() }
        await until { await second.isHolding }
        #expect(loading.phase == .loading)
        loading.startSignIn()
        #expect(second.signIns.started == 0)
        await second.release()
        await load.value

        let unset = VaultStore(makeClient: { nil }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        unset.startSignIn()
        #expect(unset.signIn == .idle)
    }

    @Test func aFailureShowsAndCanBeTriedAgain() async {
        let (store, client, _) = await signedOut()
        for error in [VaultError.signInDenied, .signInExpired, .network(detail: nil), .invalidOutput] {
            store.startSignIn()
            #expect(store.signIn == .starting)
            client.signIns.yield()
            client.signIns.finish(error)
            await until { store.signIn == .failed(error) }
            #expect(store.phase == .failed(.signedOut(detail: nil)))
        }
        #expect(await client.listCalls == 1)
        store.cancelSignIn()
        #expect(store.signIn == .idle)
        // A reload that finds a session leaves no old failure for the next time.
        store.startSignIn()
        client.signIns.finish(.signInDenied)
        await until { store.signIn == .failed(.signInDenied) }
        await client.setItems([])
        await store.reload()
        #expect(store.phase == .ready)
        #expect(store.signIn == .idle)
    }

    @Test func aRefusalTurnsTheOfferOff() async {
        let (store, client, _) = await signedOut()
        #expect(store.canOffer(.signIn))
        let asked = Flag()
        withObservationTracking { _ = store.canOffer(.signIn) } onChange: { asked.isSet = true }
        store.startSignIn()
        client.steps.isOn = false
        client.signIns.finish(.unsupportedCLI)
        await until { store.signIn == .failed(.unsupportedCLI) }
        #expect(asked.isSet)
        #expect(!store.canOffer(.signIn))
        store.startSignIn()
        #expect(client.signIns.started == 1)
    }

    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        var isSet: Bool { get { lock.withLock { value } } set { lock.withLock { value = newValue } } }
    }

    @Test func cancelLeavesNoError() async {
        for hasCode in [false, true] {
            let (store, client, pages) = await signedOut()
            store.startSignIn()
            if hasCode {
                client.signIns.yield()
                await until { store.signIn == Self.waiting }
            } else {
                // The store reads the stream by now.
                for _ in 0..<20 { await Task.yield() }
            }
            store.cancelSignIn()
            #expect(store.signIn == .idle)
            await until { client.signIns.ended == 1 }
            for _ in 0..<50 { await Task.yield() }
            #expect(store.signIn == .idle)
            #expect(store.phase == .failed(.signedOut(detail: nil)))
            #expect(await client.listCalls == 1)
            #expect(pages.opened.count == (hasCode ? 1 : 0))
            store.startSignIn()
            #expect(client.signIns.started == 2)
            store.cancelSignIn()
        }
    }

    @Test func aLockEndsIt() async {
        for hasCode in [false, true] {
            for ends in [{ $0.lock() }, { $0.configurationDidChange() }, { $0.endSession(.launchFailed) }] as [@MainActor (VaultStore) -> Void] {
                let (store, client, pages) = await signedOut()
                store.startSignIn()
                if hasCode {
                    client.signIns.yield()
                    await until { store.signIn == Self.waiting }
                } else {
                    for _ in 0..<20 { await Task.yield() }
                }
                ends(store)
                let phase = store.phase
                #expect(store.signIn == .idle)
                await until { client.signIns.ended == 1 }
                client.signIns.yield()
                client.signIns.finish()
                for _ in 0..<50 { await Task.yield() }
                #expect(store.signIn == .idle)
                #expect(store.phase == phase)
                #expect(await client.listCalls == 1)
                #expect(pages.opened.count == (hasCode ? 1 : 0))
            }
        }
    }

    /// The end is on its way to the store when the lock comes.
    @Test func anEndAfterALockLoadsNothing() async {
        let (store, client, _) = await signedOut()
        store.startSignIn()
        client.signIns.yield()
        await until { store.signIn == Self.waiting }
        client.signIns.finish()
        store.lock()
        for _ in 0..<50 { await Task.yield() }
        #expect(store.phase == .locked(nil))
        #expect(store.signIn == .idle)
        #expect(await client.listCalls == 1)
    }

    @Test func aStoreThatIsGoneEndsIt() async {
        let client = MockVaultClient(listError: .signedOut(detail: nil))
        do {
            let (store, _, _) = await signedOut(client)
            store.startSignIn()
            client.signIns.yield()
            await until { store.signIn == Self.waiting }
        }
        await until { client.signIns.ended == 1 }
    }

    @Test func aReloadLeavesItOrEndsIt() async {
        let (store, client, pages) = await signedOut()
        store.startSignIn()
        client.signIns.yield()
        await until { store.signIn == Self.waiting }
        await client.holdNext()
        let load = Task { await store.reload() }
        await until { await client.isHolding }
        // Nothing moves while the list is asked.
        #expect(store.phase == .failed(.signedOut(detail: nil)))
        #expect(store.signIn == Self.waiting)
        await client.release()
        await load.value
        #expect(store.phase == .failed(.signedOut(detail: nil)))
        #expect(store.signIn == Self.waiting)
        #expect(client.signIns.ended == 0)

        // Signed in from a terminal meanwhile.
        await client.setItems([])
        await store.reload()
        #expect(store.phase == .ready)
        #expect(store.signIn == .idle)
        await until { client.signIns.ended == 1 }

        for error in [VaultError.cliLocked(detail: nil), .network(detail: nil)] {
            let (store, client, _) = await signedOut()
            store.startSignIn()
            await client.setListError(error)
            await store.reload()
            #expect(store.phase == .failed(error))
            #expect(store.signIn == .idle)
            await until { client.signIns.ended == 1 }
        }
        #expect(pages.opened.count == 1)
    }

    @Test func aLoadFromBeforeTheSignInIsDropped() async {
        let (store, client, _) = await signedOut()
        store.startSignIn()
        client.signIns.yield()
        await until { store.signIn == Self.waiting }
        await client.holdNext()
        let early = Task { await store.reload() }
        await until { await client.isHolding }
        await client.setItems([Fixtures.item("1", "One")])
        client.signIns.finish()
        await until { store.phase == .ready }
        await client.setListError(.signedOut(detail: nil))
        await client.release()
        await early.value
        #expect(store.phase == .ready)
        #expect(store.items.count == 1)
    }

    // MARK: The first master password

    private static let typed = SecretValue("Synthetic-Passw0rd")

    private func withoutKeys() async -> (VaultStore, MockVaultClient) {
        let (store, client, _) = await signedOut(MockVaultClient(listError: .noKeys(detail: nil)))
        #expect(store.phase == .failed(.noKeys(detail: nil)))
        return (store, client)
    }

    @Test func createsThePasswordAndLoadsTheList() async throws {
        let (store, client) = await withoutKeys()
        await client.holdNextOne()
        let creating = Task { try await store.createMasterPassword(Self.typed) }
        await until { await client.isHolding }
        #expect(store.isCreatingPassword)
        await #expect(throws: VaultError.busy) { try await store.createMasterPassword(Self.typed) }
        await #expect(throws: VaultError.busy) { try await store.unlockCLI(with: Self.typed) }
        await #expect(throws: VaultError.busy) { try await store.signOut() }
        // The form stays as it is.
        let locks = store.lockCount
        await store.reload()
        #expect(store.phase == .failed(.noKeys(detail: nil)))
        #expect(store.lockCount == locks)
        #expect(await client.listCalls == 1)
        await client.setItems([Fixtures.item("1", "One")])
        await client.release()
        try await creating.value
        #expect(store.phase == .ready)
        #expect(!store.isCreatingPassword)
        #expect(await client.changes == ["create password"])
        #expect(await client.listCalls == 2)
    }

    @Test func createsItOnlyForAnAccountWithoutKeys() async {
        for error in [VaultError.signedOut(detail: nil), .cliLocked(detail: nil), .network(detail: nil)] {
            let (store, client, _) = await signedOut(MockVaultClient(listError: error))
            await #expect(throws: VaultError.busy) { try await store.createMasterPassword(Self.typed) }
            #expect(await client.changes.isEmpty)
        }
        let (ready, client, _) = await signedOut(MockVaultClient())
        await #expect(throws: VaultError.busy) { try await ready.createMasterPassword(Self.typed) }
        ready.lock()
        await #expect(throws: VaultError.locked) { try await ready.createMasterPassword(Self.typed) }
        #expect(await client.changes.isEmpty)
    }

    @Test func aRefusedPasswordChangesNothing() async {
        let (store, client) = await withoutKeys()
        let locks = store.lockCount
        await client.setChangeError(.invalidInput("One number"))
        await #expect(throws: VaultError.invalidInput("One number")) { try await store.createMasterPassword(Self.typed) }
        await client.setChangeError(.unsupportedCLI)
        let asked = Flag()
        withObservationTracking { _ = store.canOffer(.createPassword) } onChange: { asked.isSet = true }
        await #expect(throws: VaultError.unsupportedCLI) { try await store.createMasterPassword(Self.typed) }
        #expect(asked.isSet)
        #expect(store.phase == .failed(.noKeys(detail: nil)))
        #expect(store.lockCount == locks)
        #expect(!store.isCreatingPassword)
        #expect(await client.listCalls == 1)
    }

    @Test func keysThatExistLandInTheUnlockForm() async {
        let (store, client) = await withoutKeys()
        let error = VaultError.cliLocked(detail: "This account has a master password already. Enter it to unlock.")
        await client.setChangeError(error)
        await #expect(throws: error) { try await store.createMasterPassword(Self.typed) }
        #expect(store.phase == .failed(error))
        #expect(await client.listCalls == 1)
    }

    @Test func anotherFailureLooksAtTheList() async {
        for error in [VaultError.outcomeUnknown, .network(detail: nil), .commandFailed(status: 1, detail: "The signed-in account changed.")] {
            let (store, client) = await withoutKeys()
            await client.setChangeError(error)
            await client.setListError(.cliLocked(detail: nil))
            await #expect(throws: error) { try await store.createMasterPassword(Self.typed) }
            #expect(store.phase == .failed(.cliLocked(detail: nil)))
            #expect(await client.listCalls == 2)
        }
    }

    @Test func aLockWhileItRunsStoresNothing() async {
        for error in [nil, VaultError.cliLocked(detail: "x"), .invalidInput("x")] {
            let (store, client) = await withoutKeys()
            await client.setChangeError(error)
            await client.holdNextOne()
            let creating = Task { try await store.createMasterPassword(Self.typed) }
            await until { await client.isHolding }
            store.lock()
            await client.release()
            await #expect(throws: VaultError.locked) { try await creating.value }
            #expect(store.phase == .locked(nil))
            #expect(!store.isCreatingPassword)
            #expect(await client.listCalls == 1)
        }
        // Unlocked again meanwhile: that list found no keys.
        let (store, client) = await withoutKeys()
        await client.holdNextOne()
        let creating = Task { try await store.createMasterPassword(Self.typed) }
        await until { await client.isHolding }
        store.lock()
        await store.unlock()
        #expect(store.phase == .failed(.noKeys(detail: nil)))
        await client.setItems([])
        await client.release()
        await #expect(throws: VaultError.locked) { try await creating.value }
        #expect(store.phase == .ready)
    }
}
