import Foundation
import Testing
@testable import RelicDesktopCore

private func client(_ runner: MockRunner, support: SessionSupport = SessionSupport()) -> RelicCLIClient {
    RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, environment: { _ in ["PATH": "/usr/bin"] },
                   support: CLIOptionSupport(), sessionSupport: support)
}

private func result(_ json: String, status: Int32 = 0) -> CommandResult {
    CommandResult(status: status, stdout: Data(json.utf8))
}

private func refusal(_ code: String, _ message: String) -> CommandResult {
    CommandResult(status: 1, stdout: ProjectFixtures.error(code, message))
}

@Suite("The CLI's session")
struct SessionClientTests {
    @Test func passwordsGoOverStdinOnly() async throws {
        let runner = MockRunner { request in
            result(request.arguments.contains("unlock") ? #"{"status":"unlocked"}"# : #"{"status":"changed"}"#)
        }
        let typed = SecretValue("synthetic \"pass\"\nword"), new = SecretValue("--synthetic-new")
        try await client(runner).unlock(with: typed)
        try await client(runner).changePassword(from: typed, to: new)
        #expect(runner.requests.map(\.arguments) == [
            ["password", "unlock", "--stdin", "--json"], ["password", "change", "--stdin", "--json"],
        ])
        #expect(runner.requests.map(\.timeout) == [45, 75])
        let sent = try runner.requests.map { try JSONDecoder().decode([String: String].self, from: $0.standardInput ?? Data()) }
        #expect(sent == [["password": typed.reveal()], ["currentPassword": typed.reveal(), "newPassword": new.reveal()]])
        for request in runner.requests {
            #expect(!request.arguments.joined().contains("synthetic"))
            #expect(!request.environment.values.joined().contains("synthetic"))
        }
        await #expect(throws: VaultError.invalidInput("Enter your master password.")) {
            try await client(runner).unlock(with: SecretValue(""))
        }
        #expect(runner.requests.count == 2)
    }

    @Test func aWrongTypedPasswordIsNotAboutTheSession() async {
        for answer in [refusal("password_incorrect", "Incorrect password."), refusal("failed", "Incorrect password.")] {
            let runner = MockRunner { _ in answer }
            await #expect(throws: VaultError.typedPasswordIncorrect) { try await client(runner).unlock(with: SecretValue("x")) }
            await #expect(throws: VaultError.typedPasswordIncorrect) {
                try await client(runner).changePassword(from: SecretValue("x"), to: SecretValue("y"))
            }
        }
        #expect(!VaultError.typedPasswordIncorrect.isAboutSession)
    }

    /// The password is changed by then. The app has it, so it has the CLI save it.
    @Test func aChangedPasswordThatWasNotSavedIsSavedByUnlocking() async throws {
        let notSaved = refusal("password_not_saved", "Password changed, but it couldn't be saved on this device. Run `relic password unlock` to save the new password.")
        let saves = MockRunner { request in
            request.arguments.contains("change") ? notSaved : result(#"{"status":"unlocked"}"#)
        }
        try await client(saves).changePassword(from: SecretValue("old"), to: SecretValue("synthetic-new"))
        #expect(saves.requests.map(\.arguments) == [
            ["password", "change", "--stdin", "--json"], ["password", "unlock", "--stdin", "--json"],
        ])
        let unlockInput = try JSONDecoder().decode([String: String].self, from: saves.requests[1].standardInput ?? Data())
        #expect(unlockInput == ["password": "synthetic-new"])

        // The Mac can't keep it now either. The window then asks for the new password.
        let sentence = "Your master password is changed, but this Mac couldn’t save it. Unlock with the new password."
        for second in [refusal("failed", "Couldn't save the password."), refusal("network", "Couldn't reach Relic."),
                       refusal("password_incorrect", "Incorrect password.")] {
            let fails = MockRunner { request in request.arguments.contains("change") ? notSaved : second }
            await #expect(throws: VaultError.cliLocked(detail: sentence)) {
                try await client(fails).changePassword(from: SecretValue("old"), to: SecretValue("synthetic-new"))
            }
            // An error about the session has the client ask the CLI what it can do, which is a third run.
            #expect(fails.requests.prefix(2).map { $0.arguments[1] } == ["change", "unlock"])
        }
        #expect(VaultError.cliLocked(detail: sentence).isAboutSession)
        // The unlock form says the app's own sentence under its field, and never one of the CLI's.
        #expect(VaultError.cliLocked(detail: sentence).unlockNote == sentence)
        #expect(VaultError.cliLocked(detail: "This account has a master password already. Enter it to unlock.").unlockNote != nil)
        #expect(VaultError.cliLocked(detail: "Your master password is set, but this Mac couldn’t save it. Enter it to unlock.").unlockNote != nil)
        #expect(VaultError.cliLocked(detail: "No stored password. Run `relic password unlock`.").unlockNote == nil)
        #expect(VaultError.cliLocked(detail: nil).unlockNote == nil)
        #expect(VaultError.passwordIncorrect(detail: sentence).unlockNote == nil)
        // Unlocking alone has no such answer to give.
        let odd = MockRunner { _ in notSaved }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Password changed, but it couldn't be saved on this device. Run `relic password unlock` to save the new password.")) {
            try await client(odd).unlock(with: SecretValue("x"))
        }
    }

    @Test func aTypedPasswordIsInNoError() async {
        let typed = "Synthetic-Passw0rd"
        for code in ["failed", "invalid_option", "not_logged_in", "network"] {
            let runner = MockRunner { _ in refusal(code, "Refused \(typed) here.") }
            for run in [{ try await client(runner).unlock(with: SecretValue(typed)) },
                        { try await client(runner).changePassword(from: SecretValue("old"), to: SecretValue(typed)) }] as [@Sendable () async throws -> Void] {
                do {
                    try await run()
                    Issue.record("did not throw")
                } catch {
                    #expect(!"\(error)".contains(typed))
                    #expect(!((error as? VaultError)?.message.contains(typed) ?? true))
                }
            }
        }
        let weak = MockRunner { _ in refusal("invalid_option", "New password does not meet requirements: One number") }
        await #expect(throws: VaultError.invalidInput("New password does not meet requirements: One number")) {
            try await client(weak).changePassword(from: SecretValue("a"), to: SecretValue("b"))
        }
    }

    @Test func signsOutWithAndWithoutJSON() async throws {
        let newer = MockRunner { request in
            request.arguments == ["whoami", "--json"] ? refusal("not_logged_in", "Not logged in.") : result(#"{"status":"logged_out"}"#)
        }
        let newerSupport = SessionSupport()
        try await client(newer, support: newerSupport).signOut()
        #expect(newer.requests.map(\.arguments) == [["logout", "--json"], ["whoami", "--json"]])
        #expect(client(newer, support: newerSupport).canOffer(.unlock))

        let old = MockRunner { request in
            request.arguments.contains("--json")
                ? CommandResult(status: 1, stderr: Data("error: unknown option '--json'".utf8))
                : CommandResult(status: 0, stdout: Data("Logged out.".utf8))
        }
        let oldSupport = SessionSupport()
        try await client(old, support: oldSupport).signOut()
        #expect(old.requests.map(\.arguments) == [["logout", "--json"], ["logout"], ["whoami", "--json"]])
        #expect(!client(old, support: oldSupport).canOffer(.unlock))

        let unclear = MockRunner { _ in result("{}") }
        await #expect(throws: VaultError.outcomeUnknown) { try await client(unclear).signOut() }
    }

    @Test func knowsTheStepsBeforeASessionErrorIsThrown() async throws {
        let support = SessionSupport()
        let newer = MockRunner { _ in refusal("password_required", "Locked.") }
        #expect(!client(newer, support: support).canOffer(.unlock))
        await #expect(throws: VaultError.cliLocked(detail: "Locked.")) { _ = try await client(newer, support: support).listItems() }
        #expect(newer.requests.last?.arguments == ["whoami", "--json"])
        #expect(client(newer, support: support).canOffer(.unlock))
        #expect(client(newer, support: support).canOffer(.signIn))
        // Asked once for each file.
        let count = newer.requests.count
        _ = try? await client(newer, support: support).listItems()
        #expect(newer.requests.count == count + 1)

        // A CLI that refuses the command isn't offered again.
        let refusing = MockRunner { _ in CommandResult(status: 1, stderr: Data("error: unknown command 'unlock'".utf8)) }
        await #expect(throws: VaultError.unsupportedCLI) { try await client(refusing, support: support).unlock(with: SecretValue("x")) }
        #expect(!client(refusing, support: support).canOffer(.unlock))
        #expect(client(refusing, support: support).canOffer(.signIn))
    }

    @Test func terminalCommandsHoldPlainWordsOnly() {
        #expect(TerminalCommand.approveAccess("acc_1") == "relic access approve acc_1")
        #expect(TerminalCommand.approveAccess("-acc") == "relic access approve -- -acc")
        #expect(TerminalCommand.revealField("value", ofItem: "itm-1") == "relic vault reveal itm-1 value")
        #expect(TerminalCommand.revealField("--x", ofItem: "itm") == "relic vault reveal -- itm --x")
        for bad in ["a b", "a'b", "a\"b", "$HOME", "`id`", "a;b", "a\nb", "", String(repeating: "x", count: 129)] {
            #expect(TerminalCommand.approveAccess(bad) == nil)
            #expect(TerminalCommand.revealField(bad, ofItem: "itm") == nil)
            #expect(TerminalCommand.revealField("value", ofItem: bad) == nil)
        }
    }
}

@Suite("Changing vault items")
struct VaultItemClientTests {
    private static let link = NewVaultLink(field: "value", variable: "STRIPE_KEY", projectID: "prj_1", environment: "Dev", folder: "-a=\"b\"")
    private static let listed = VaultLink(projectId: "prj_1", environmentId: "env_1", environment: "--dev", folder: "web", variable: "KEY", field: "value")

    private static let answer = #"{"id":"itm_a1","deleted":true,"link":{"projectId":"prj_1","as":"STRIPE_KEY","field":"value"},"removed":[{"projectId":"prj_1","as":"KEY","field":"value"}]}"#

    @Test func argumentsAndStdinAreExact() async throws {
        let runner = MockRunner { request in
            result(request.arguments[1] != "expiry" ? Self.answer : request.arguments.contains("--clear")
                ? #"{"id":"itm_a1","expiresAt":null}"# : #"{"id":"itm_a1","expiresAt":"2100-01-01T00:00:00.000Z"}"#)
        }
        let client = client(runner)
        try await client.update(VaultItemChange(name: "--yes", fields: ["value": SecretValue("synthetic\n\"v\"")]), of: "itm_a1", ifRevision: 3)
        try await client.delete("itm_a1")
        try await client.setExpiry(Date(timeIntervalSince1970: 4_102_444_800.9), of: "itm_a1")
        try await client.setExpiry(nil, of: "itm_a1")
        try await client.link(Self.link, of: "itm_a1")
        var replacing = Self.link
        replacing.replacesExisting = true
        replacing.folder = nil
        try await client.link(replacing, of: "itm_a1")
        try await client.unlink(Self.listed, of: "itm_a1")
        #expect(runner.requests.map(\.arguments) == [
            ["vault", "update", "--json", "--stdin", "--merge", "--if-revision=3", "--", "itm_a1"],
            ["vault", "delete", "--json", "--yes", "--", "itm_a1"],
            ["vault", "expiry", "--json", "--at=2100-01-01T00:00:00Z", "--", "itm_a1"],
            ["vault", "expiry", "--json", "--clear", "--", "itm_a1"],
            ["vault", "link", "--json", "--as=STRIPE_KEY", "--field=value", "--environment=Dev", "--project=prj_1",
             "--folder=-a=\"b\"", "--", "itm_a1"],
            ["vault", "link", "--json", "--as=STRIPE_KEY", "--field=value", "--environment=Dev", "--project=prj_1",
             "--override", "--", "itm_a1"],
            ["vault", "unlink", "--json", "--as=KEY", "--environment=--dev", "--field=value", "--project=prj_1",
             "--folder=web", "--", "itm_a1"],
        ])
        #expect(runner.requests.map(\.timeout) == [135, 105, 135, 135, 255, 255, 135])
        #expect(runner.requests.first?.standardInput == Data(#"{"fields":{"value":"synthetic\n\"v\""},"name":"--yes"}"#.utf8))
        #expect(runner.requests.dropFirst().allSatisfy { $0.standardInput == nil })
    }

    @Test func onlyAClearAnswerIsASuccess() async {
        let runner = MockRunner { _ in result(#"{"id":"itm_other","expiresAt":null}"#) }
        let client = client(runner)
        let calls: [@Sendable () async throws -> Void] = [
            { try await client.update(VaultItemChange(name: "x"), of: "itm_a1", ifRevision: 1) },
            { try await client.delete("itm_a1") },
            { try await client.setExpiry(nil, of: "itm_a1") },
            { try await client.link(Self.link, of: "itm_a1") },
            { try await client.unlink(Self.listed, of: "itm_a1") },
        ]
        for call in calls { await #expect(throws: VaultError.outcomeUnknown) { try await call() } }
        // A missing key isn't a removed date.
        let missing = MockRunner { _ in result(#"{"id":"itm_a1"}"#) }
        await #expect(throws: VaultError.outcomeUnknown) { try await clientFor(missing).setExpiry(nil, of: "itm_a1") }
        let wrong = MockRunner { _ in result(#"{"id":"itm_a1","expiresAt":"2100-01-02T00:00:00.000Z"}"#) }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await clientFor(wrong).setExpiry(Date(timeIntervalSince1970: 4_102_444_800), of: "itm_a1")
        }
    }

    private func clientFor(_ runner: MockRunner) -> RelicCLIClient { client(runner) }

    @Test func namesTheTwoRefusalsThatHaveAnAnswer() async {
        let stale = "Item changed elsewhere. Reload your vault and try again."
        for answer in [refusal("failed", stale), refusal("item_changed", "Anything")] {
            await #expect(throws: VaultError.itemChanged) {
                try await client(MockRunner { _ in answer }).update(VaultItemChange(name: "x"), of: "itm_a1", ifRevision: 1)
            }
        }
        let taken = refusal("invalid_option", "KEY already exists in Dev. Pass --override to replace it with the personal value.")
        await #expect(throws: VaultError.linkWouldReplace(variable: "STRIPE_KEY", place: "Dev/-a=\"b\"")) {
            try await client(MockRunner { _ in taken }).link(Self.link, of: "itm_a1")
        }
        await #expect(throws: VaultError.invalidInput("No such field.")) {
            try await client(MockRunner { _ in refusal("invalid_option", "No such field.") }).link(Self.link, of: "itm_a1")
        }
        // CLI 0.16.1 can only replace a whole item, so nothing is tried without the option.
        let old = MockRunner { _ in CommandResult(status: 1, stderr: Data("error: unknown option '--merge'".utf8)) }
        await #expect(throws: VaultError.unsupportedCLI) {
            try await client(old).update(VaultItemChange(name: "x"), of: "itm_a1", ifRevision: 1)
        }
        #expect(old.requests.count == 1)
    }

    @Test func aTypedFieldIsInNoError() async {
        let runner = MockRunner { _ in refusal("failed", "Refused synthetic-typed here.") }
        do {
            try await client(runner).update(VaultItemChange(fields: ["value": SecretValue("synthetic-typed")]), of: "itm_a1", ifRevision: 1)
            Issue.record("did not throw")
        } catch { #expect(!"\(error)".contains("synthetic-typed")) }
    }

    @Test func badInputRunsNothing() async {
        let runner = MockRunner { _ in result("{}") }
        let client = client(runner)
        var production = Self.link, number = Self.link, expiry = Self.link
        production.environment = "production"
        number.variable = "1KEY"
        expiry.field = "expires_at"
        for link in [production, number, expiry] {
            await #expect(throws: VaultError.self) { try await client.link(link, of: "itm_a1") }
        }
        await #expect(throws: VaultError.self) { try await client.setExpiry(Date(timeIntervalSince1970: 1), of: "itm_a1") }
        await #expect(throws: VaultError.self) { try await client.setExpiry(Date(timeIntervalSince1970: 253_402_300_800), of: "itm_a1") }
        await #expect(throws: VaultError.self) { try await client.delete("-itm") }
        await #expect(throws: VaultError.self) { _ = try await client.showItem("-itm") }
        #expect(runner.requests.isEmpty)
        #expect(throws: VaultError.self) { try VaultItemChange().validated(for: .api) }
        #expect(throws: VaultError.self) { try VaultItemChange(fields: ["value": SecretValue("x")]).validated(for: nil) }
        #expect(throws: VaultError.self) { try VaultItemChange(fields: ["password": SecretValue("x")]).validated(for: .api) }
        #expect(throws: VaultError.self) { try VaultItemChange(fields: ["value": SecretValue("")]).validated(for: .api) }
        #expect(throws: Never.self) { try VaultItemChange(name: "x").validated(for: nil) }
        #expect(VaultLink.accepts(environmentNamed: "Development"))
        #expect(!VaultLink.accepts(environmentNamed: "staging"))
    }
}

@MainActor
@Suite("Vault store: session and changes")
struct VaultStoreChangeTests {
    private static let item = VaultItem(id: "itm_a1", name: "Stripe", kind: "api", revision: 3, updatedAt: Date(timeIntervalSince1970: 0), linkCount: 0)
    private static let link = NewVaultLink(field: "value", variable: "KEY", projectID: "prj_1", environment: "dev")

    private func unlocked(_ client: MockVaultClient, authenticator: any UserAuthenticating = MockAuthenticator()) async -> VaultStore {
        let clock = TestClock()
        let store = VaultStore(makeClient: { client }, authenticator: authenticator, requiresAuthentication: { false }, now: { clock.now })
        await store.unlock()
        return store
    }

    private func opened(authenticator: any UserAuthenticating = MockAuthenticator()) async -> (VaultStore, MockVaultClient) {
        let client = MockVaultClient(items: [Self.item])
        await client.setDetail(VaultItemDetail(id: "itm_a1", revision: 3, fields: ["value"], links: []))
        let store = await unlocked(client, authenticator: authenticator)
        await store.loadDetail(for: "itm_a1")
        return (store, client)
    }

    @Test func aWrongPasswordLeavesTheStackAsItIs() async throws {
        let client = MockVaultClient(listError: .cliLocked(detail: nil))
        let store = await unlocked(client)
        let locks = store.lockCount
        #expect(store.canOffer(.unlock))
        await client.setChangeError(.typedPasswordIncorrect)
        await #expect(throws: VaultError.typedPasswordIncorrect) { try await store.unlockCLI(with: SecretValue("x")) }
        #expect(store.phase == .failed(.cliLocked(detail: nil)))
        #expect(store.lockCount == locks)
        #expect(!store.isUnlockingCLI)
        await client.setChangeError(.noKeys(detail: nil))
        await #expect(throws: VaultError.noKeys(detail: nil)) { try await store.unlockCLI(with: SecretValue("x")) }
        #expect(store.phase == .failed(.noKeys(detail: nil)))
        await client.setChangeError(nil)
        try await store.unlockCLI(with: SecretValue("x"))
        store.lock()
        await #expect(throws: VaultError.locked) { try await store.unlockCLI(with: SecretValue("x")) }
        #expect(await client.changes.count == 3)
    }

    @Test func signingOutEndsTheSession() async throws {
        let (store, client) = await opened()
        try await store.signOut()
        #expect(store.phase == .failed(.signedOut(detail: nil)))
        #expect(store.items.isEmpty)
        #expect(!store.isSigningOut)
        #expect(await client.changes == ["sign out"])
    }

    @Test func anUnclearSignOutLooksAtTheList() async throws {
        let (store, client) = await opened()
        await client.setChangeError(.outcomeUnknown)
        await #expect(throws: VaultError.outcomeUnknown) { try await store.signOut() }
        #expect(store.phase == .ready)
        await client.setListError(.signedOut(detail: "x"))
        try await store.signOut()
        #expect(store.phase == .failed(.signedOut(detail: "x")))
        await client.setChangeError(.commandFailed(status: 1, detail: "No."))
        let (other, second) = await opened()
        await second.setChangeError(.commandFailed(status: 1, detail: "No."))
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "No.")) { try await other.signOut() }
        #expect(other.phase == .ready)
    }

    @Test func aNewMasterPasswordReloadsOnlyWhatCanBeWrong() async throws {
        let (store, client) = await opened()
        let old = SecretValue("a"), new = SecretValue("b")
        try await store.changeMasterPassword(from: old, to: new)
        for error in [VaultError.typedPasswordIncorrect, .invalidInput("weak")] {
            await client.setChangeError(error)
            await #expect(throws: error) { try await store.changeMasterPassword(from: old, to: new) }
        }
        #expect(await client.listCalls == 1)
        #expect(store.phase == .ready)
        await client.setChangeError(.commandFailed(status: 1, detail: "Not stored."))
        await client.setListError(.cliLocked(detail: nil))
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "Not stored.")) {
            try await store.changeMasterPassword(from: old, to: new)
        }
        #expect(await client.listCalls == 2)
        #expect(store.phase == .failed(.cliLocked(detail: nil)))
        #expect(!store.isSaving)
    }

    @Test func anEditSendsTheListedRevisionAndReloads() async throws {
        let (store, client) = await opened()
        await #expect(throws: VaultError.invalidInput("Nothing was changed.")) {
            try await store.update("itm_a1", with: VaultItemChange(name: "Stripe"))
        }
        try await store.update("itm_a1", with: VaultItemChange(name: "Stripe", fields: ["value": SecretValue("v")]))
        #expect(await client.changes == [#"update itm_a1 3 - ["value"]"#])
        #expect(await client.listCalls == 2)
        #expect(await client.showCalls == ["itm_a1", "itm_a1"])

        // The next try has the newer revision, so it goes through.
        await client.setItems([VaultItem(id: "itm_a1", name: "Stripe", kind: "api", revision: 9, updatedAt: Date(timeIntervalSince1970: 0), linkCount: 0)])
        await client.setChangeError(.itemChanged)
        await #expect(throws: VaultError.itemChanged) { try await store.update("itm_a1", with: VaultItemChange(name: "New")) }
        await client.setChangeError(nil)
        try await store.update("itm_a1", with: VaultItemChange(name: "New"))
        #expect(await client.changes.suffix(2) == ["update itm_a1 3 New []", "update itm_a1 9 New []"])
        await #expect(throws: VaultError.notFound(.item, detail: nil)) { try await store.delete("itm_gone") }
    }

    @Test func aLinkShowsAlthoughTheRevisionIsTheSame() async throws {
        let (store, client) = await opened()
        let made = VaultLink(projectId: "prj_1", environmentId: "env_1", environment: "dev", variable: "KEY", field: "value")
        await client.setDetail(VaultItemDetail(id: "itm_a1", revision: 3, fields: ["value"], links: [made]))
        try await store.link("itm_a1", as: Self.link)
        guard case .loaded(let detail) = store.details["itm_a1"] else { Issue.record("not loaded"); return }
        #expect(detail.links == [made])
        try await store.unlink(made, of: "itm_a1")
        try await store.setExpiry(nil, of: "itm_a1")
        await client.setItems([])
        try await store.delete("itm_a1")
        #expect(store.items.isEmpty)
        #expect(store.details.isEmpty)
        #expect(await client.changes == ["link itm_a1 KEY", "unlink itm_a1 KEY", "expiry itm_a1 none", "delete itm_a1"])
    }

    @Test func aLinkAsksEveryTime() async throws {
        let prompt = HeldAuthenticator()
        let (store, client) = await opened(authenticator: prompt)
        for replaces in [false, true] {
            var link = Self.link
            link.replacesExisting = replaces
            let sent = link
            let linking = Task { try await store.link("itm_a1", as: sent) }
            while await prompt.openPrompts == 0 { await Task.yield() }
            #expect(store.guarded == .authenticating)
            #expect(await client.changes.count == (replaces ? 1 : 0))
            await #expect(throws: VaultError.busy) { try await store.delete("itm_a1") }
            await prompt.answer()
            try await linking.value
            #expect(store.guarded == nil)
        }
        #expect(await prompt.reasons == Array(repeating: "link a field of Stripe to a project", count: 2))

        let cancelled = Task { try await store.link("itm_a1", as: Self.link) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        await prompt.answer(.failure(VaultError.authenticationCancelled))
        await #expect(throws: VaultError.authenticationCancelled) { try await cancelled.value }
        #expect(await client.changes.count == 2)
        #expect(!store.isSaving)

        // Nobody is asked about something that can't be sent.
        var bad = Self.link
        bad.environment = "production"
        await #expect(throws: VaultError.self) { try await store.link("itm_a1", as: bad) }
        #expect(await prompt.reasons.count == 3)
    }

    @Test func aLockDuringTheQuestionRunsNothing() async throws {
        let prompt = HeldAuthenticator()
        let (store, client) = await opened(authenticator: prompt)
        let linking = Task { try await store.link("itm_a1", as: Self.link) }
        while await prompt.openPrompts == 0 { await Task.yield() }
        store.lock()
        #expect(store.guarded == nil)
        await prompt.answer()
        await #expect(throws: VaultError.locked) { try await linking.value }
        #expect(await client.changes.isEmpty)
    }

    @Test func aChangeThatEndsAfterALockIsLoadedAgain() async throws {
        let (store, client) = await opened()
        await client.holdNextOne()
        let deleting = Task { try await store.delete("itm_a1") }
        while await !client.isHolding { await Task.yield() }
        store.lock()
        #expect(store.isSaving)
        await store.unlock()
        #expect(store.items.count == 1)
        await client.setItems([])
        await client.release()
        await #expect(throws: VaultError.locked) { try await deleting.value }
        #expect(store.items.isEmpty)
        #expect(!store.isSaving)
    }

    @Test func aReloadFromBeforeTheChangeIsDropped() async throws {
        let (store, client) = await opened()
        await client.holdNext()
        let early = Task { await store.reload() }
        while await !client.isHolding { await Task.yield() }
        await client.setItems([])
        try await store.delete("itm_a1")
        #expect(store.items.isEmpty)
        #expect(!store.isRefreshing)
        await client.setItems([Self.item])
        await client.release()
        await early.value
        #expect(store.items.isEmpty)
    }
}
