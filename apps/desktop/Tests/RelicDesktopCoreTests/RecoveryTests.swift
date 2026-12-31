import Foundation
import Testing
@testable import RelicDesktopCore

private func result(_ json: String, status: Int32 = 0) -> CommandResult {
    CommandResult(status: status, stdout: Data(json.utf8))
}

private func refusal(_ code: String, _ message: String) -> CommandResult {
    CommandResult(status: 1, stdout: ProjectFixtures.error(code, message))
}

private func failure(_ code: String, _ message: String) -> String {
    #"{"error":{"code":"\#(code)","message":"\#(message)"}}"#
}

private func client(_ command: MockCommand = MockCommand([]), runner: MockRunner = MockRunner { _ in CommandResult(status: 0) },
                    support: SessionSupport = SessionSupport()) -> RelicCLIClient {
    RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner, streamer: command,
                   environment: { _ in ["PATH": "/usr/bin"] }, support: CLIOptionSupport(), sessionSupport: support,
                   tickets: ConsentTickets())
}

private func input(_ request: CommandRequest) -> [String: String] {
    (try? JSONDecoder().decode([String: String].self, from: request.standardInput ?? Data())) ?? [:]
}

private func knowing() -> SessionSupport {
    let support = SessionSupport()
    support.record(answersWhoami: true, Fixtures.executable)
    return support
}

/// Not a code of any account: every group is the same.
private let syntheticCode = Array(repeating: "ABCD", count: 8).joined(separator: "-")
private let created = Date(timeIntervalSince1970: 1_700_000_000)
/// What an older CLI says about a command that it doesn't know.
private let unknownCommand = refusal("invalid_option", "Unknown command. Run `relic --help` to see the commands.")

@Suite("Recovery documents")
struct RecoveryDocumentTests {
    @Test func readsTheStatus() throws {
        #expect(try RecoveryDecoder.status(Data(#"{"hasKeys":true,"recoveryCode":{"createdAt":1700000000000},"passkeys":2,"canUnlock":true}"#.utf8))
            == RecoveryStatus(codeCreatedAt: created, passkeys: 2))
        #expect(try RecoveryDecoder.status(Data(#"{"hasKeys":false,"recoveryCode":null,"passkeys":0,"canUnlock":false,"later":1}"#.utf8))
            == RecoveryStatus(hasKeys: false, codeCreatedAt: nil, canUnlock: false))
        for text in ["", "{}", "[]", #"{"hasKeys":true,"passkeys":0,"canUnlock":true}"#,
                     #"{"hasKeys":true,"recoveryCode":{},"passkeys":0,"canUnlock":true}"#,
                     #"{"hasKeys":true,"recoveryCode":null,"passkeys":-1,"canUnlock":true}"#] {
            #expect(throws: VaultListDecodingError.self, "\(text)") { try RecoveryDecoder.status(Data(text.utf8)) }
        }
    }

    @Test func readsTheWaitingDevices() throws {
        let text = #"{"devices":[{"id":"req_1","name":"Studio Mac","createdAt":1700000000000,"expiresAt":1700000600000}]}"#
        #expect(try RecoveryDecoder.devices(Data(text.utf8)) == [WaitingDevice(id: "req_1", name: "Studio Mac")])
        #expect(try RecoveryDecoder.devices(Data(#"{"devices":[]}"#.utf8)).isEmpty)
        #expect(throws: VaultListDecodingError.self) { try RecoveryDecoder.devices(Data("{}".utf8)) }
    }

    @Test func readsOnlyAWholeNewCode() throws {
        func read(_ code: String, status: String = "created") throws -> SecretValue {
            try RecoveryDecoder.newCode(Data(#"{"status":"\#(status)","code":"\#(code)","replaced":false}"#.utf8))
        }
        #expect(try read(syntheticCode) == SecretValue(syntheticCode))
        for code in ["", "ABCD", String(syntheticCode.dropLast()), syntheticCode + "-ABCD", syntheticCode.lowercased()] {
            #expect(throws: VaultListDecodingError.self) { try read(code) }
        }
        #expect(throws: VaultListDecodingError.self) { try read(syntheticCode, status: "removed") }
    }

    @Test(arguments: [
        ("7KQ2-9XHT-4BDM", "7KQ2-9XHT-4BDM"), (" 7kq2 9xht 4bdm\n", "7KQ2-9XHT-4BDM"), ("7KQ29XHT4BDM", "7KQ2-9XHT-4BDM"),
        ("oil2-9xht-4bdm", "0112-9XHT-4BDM"), ("7KQ2-9XHT-4BD", nil), ("7KQ2-9XHT-4BDMX", nil), ("7KQ2-9XHT-4BDU", nil),
        ("", nil), ("--yes", nil),
    ] as [(String, String?)])
    func readsATypedDeviceCode(_ typed: String, _ code: String?) {
        #expect(DeviceCode.normalized(typed) == code)
    }

    @Test func argumentsAreExact() throws {
        #expect(RecoveryArguments.status == ["recovery", "status", "--json"])
        #expect(RecoveryArguments.check == ["recovery", "check", "--stdin", "--json"])
        #expect(RecoveryArguments.devices == ["device", "list", "--json"])
        #expect(RecoveryArguments.create(.review) == ["recovery", "create", "--json", "--review"])
        #expect(RecoveryArguments.create(.desktop) == ["recovery", "create", "--json", "--desktop", "--stdin"])
        #expect(RecoveryArguments.remove(.review) == ["recovery", "remove", "--json", "--review"])
        #expect(RecoveryArguments.remove(.desktop) == ["recovery", "remove", "--json", "--desktop", "--stdin"])
        #expect(try RecoveryArguments.approve(code: "7kq29xht4bdm", .review)
            == ["device", "approve", "--json", "--review", "--", "7KQ2-9XHT-4BDM"])
        #expect(try RecoveryArguments.approve(code: "7KQ2-9XHT-4BDM", .desktop)
            == ["device", "approve", "--json", "--desktop", "--stdin", "--", "7KQ2-9XHT-4BDM"])
        #expect(throws: VaultError.deviceCodeMismatch) { try RecoveryArguments.approve(code: "--json", .review) }
        #expect(try RecoveryArguments.deny(id: "req_1") == ["device", "deny", "--json", "--", "req_1"])
        #expect(throws: VaultError.self) { try RecoveryArguments.deny(id: "req 1") }
    }

    @Test func theSheetNamesTheAccountOnlyWhenItIsKnown() {
        let named = RecoverySheetText.make(code: SecretValue(syntheticCode), email: "sam@example.test", createdOn: "December 31, 2026")
        #expect(named.contains(syntheticCode))
        #expect(named.contains("Account: sam@example.test\nCreated: December 31, 2026"))
        let unnamed = RecoverySheetText.make(code: SecretValue(syntheticCode), email: nil, createdOn: "today")
        #expect(!unnamed.contains("Account:"))
        #expect(!RecoverySheetText.suggestedFileName.contains("@"))
    }

    @Test func aSavedSheetIsForThisAccountAlone() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("code.txt")
        // A file that is there already, and that others can read, is replaced and not written into.
        #expect(FileManager.default.createFile(atPath: file.path, contents: Data("old".utf8), attributes: [.posixPermissions: 0o644]))
        try RecoverySheetText.save("synthetic", to: file.path)
        #expect(try String(contentsOf: file, encoding: .utf8) == "synthetic")
        let permissions = try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int
        #expect(permissions == 0o600)
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path) == ["code.txt"])
        #expect(throws: VaultError.self) { try RecoverySheetText.save("synthetic", to: folder.path + "/missing/code.txt") }
    }
}

@Suite("Recovery commands")
struct RecoveryClientTests {
    @Test func createsACodeForTheReviewedAction() async throws {
        let runner = MockRunner { request in
            request.arguments.contains("--review")
                ? result(#"{"action":\#(ConsentFixtures.texts[9])}"#)
                : result(#"{"status":"created","code":"\#(syntheticCode)","replaced":true}"#)
        }
        let client = client(runner: runner)
        let review = try await client.reviewNewRecoveryCode()
        #expect(review.replacesCreatedAt == 1_700_000_000_000)
        #expect(try await client.createRecoveryCode(review) == SecretValue(syntheticCode))
        #expect(runner.requests.map(\.arguments) == [RecoveryArguments.create(.review), RecoveryArguments.create(.desktop)])
        #expect(runner.requests.map(\.timeout) == [105, 135])
        #expect(input(runner.requests[1]).keys.sorted() == ["ticket"])
    }

    @Test func aNewCodeThatIsUnclearMayExist() async throws {
        guard case .recoveryCreate(let review) = ConsentFixtures.action(9) else { Issue.record("not a new code"); return }
        for answer in [result("{}"), result(""), CommandResult(status: 9)] {
            await #expect(throws: VaultError.outcomeUnknown) {
                _ = try await client(runner: MockRunner { _ in answer }).createRecoveryCode(review)
            }
        }
    }

    @Test func checksACodeOverStdinOnly() async throws {
        let runner = MockRunner { _ in result(#"{"status":"valid"}"#) }
        try await client(runner: runner).checkRecoveryCode(SecretValue(syntheticCode))
        let request = try #require(runner.requests.first)
        #expect(input(request) == ["recoveryCode": syntheticCode])
        #expect(!request.arguments.joined().contains(syntheticCode))
        for (code, error) in [("recovery_code_invalid", VaultError.recoveryCodeInvalid), ("recovery_code_wrong", .recoveryCodeWrong),
                              ("no_recovery_code", .noRecoveryCode)] {
            await #expect(throws: error) {
                try await client(runner: MockRunner { _ in refusal(code, "x") }).checkRecoveryCode(SecretValue(syntheticCode))
            }
        }
        await #expect(throws: VaultError.invalidInput("Enter your recovery code.")) {
            try await client(runner: runner).checkRecoveryCode(SecretValue(""))
        }
    }

    @Test func findsAndApprovesTheDeviceWithTheCode() async throws {
        let runner = MockRunner { request in
            request.arguments.contains("--review")
                ? result(#"{"action":\#(ConsentFixtures.texts[12])}"#) : result(#"{"status":"approved","name":"Studio Mac"}"#)
        }
        let client = client(runner: runner)
        let device = try await client.reviewDevice(withCode: "7kq2 9xht 4bdm")
        #expect(device.deviceName == "Studio Mac")
        try await client.approveDevice(device)
        #expect(runner.requests.map(\.timeout) == [105, 135])
        // The CLI answered with the code of another device.
        await #expect(throws: VaultError.invalidOutput) { _ = try await client.reviewDevice(withCode: "0000-0000-0000") }
        for (code, error) in [("device_code_mismatch", VaultError.deviceCodeMismatch), ("device_request_expired", .deviceRequestExpired),
                              ("request_not_found", .notFound(.request, detail: "None waits."))] {
            await #expect(throws: error) {
                _ = try await RecoveryClientTests.asking(refusal(code, "None waits.")).reviewDevice(withCode: "7KQ2-9XHT-4BDM")
            }
        }
    }

    @Test func deniesAWaitingDevice() async throws {
        let runner = MockRunner { _ in result(#"{"status":"denied"}"#) }
        try await client(runner: runner).denyDevice(id: "req_1")
        #expect(runner.requests.map(\.arguments) == [["device", "deny", "--json", "--", "req_1"]])
        await #expect(throws: VaultError.notFound(.request, detail: "None waits.")) {
            try await RecoveryClientTests.asking(refusal("request_not_found", "None waits.")).denyDevice(id: "req_1")
        }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await RecoveryClientTests.asking(result(#"{"status":"approved"}"#)).denyDevice(id: "req_1")
        }
    }

    private static func asking(_ answer: CommandResult) -> RelicCLIClient { client(runner: MockRunner { _ in answer }) }

    @Test func anOlderCLIHasNoneOfThem() async {
        let old = Self.asking(unknownCommand)
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await old.recoveryStatus() }
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await old.reviewNewRecoveryCode() }
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await old.waitingDevices() }
        await #expect(throws: VaultError.unsupportedCLI) { _ = try await old.reviewDevice(withCode: "7KQ2-9XHT-4BDM") }
    }
}

@Suite("Unlocking without the master password")
struct OtherUnlockClientTests {
    private static let page = "https://withrelic.com/dashboard/unlock-device#7KQ2-9XHT-4BDM"
    private static let unlocked = #"{"status":"unlocked"}"#

    private static func waiting(code: String = "7KQ2-9XHT-4BDM", page: String = page) -> String {
        let time = Date().addingTimeInterval(600).ISO8601Format(.init(includingFractionalSeconds: true))
        return #"{"status":"waiting","code":"\#(code)","url":"\#(page)","expiresAt":"\#(time)"}"#
    }

    private func unlock(_ client: RelicCLIClient) async -> (codes: [SignInCode], error: VaultError?) {
        var codes: [SignInCode] = []
        do {
            for try await code in client.unlockWithDevice() { codes.append(code) }
            return (codes, nil)
        } catch {
            return (codes, error as? VaultError ?? .invalidOutput)
        }
    }

    @Test func givesTheCodeAndEndsWhenUnlocked() async throws {
        let command = MockCommand([Self.waiting(), Self.unlocked])
        let answer = await unlock(client(command))
        #expect(answer.error == nil)
        #expect(answer.codes.map(\.userCode) == ["7KQ2-9XHT-4BDM"])
        #expect(answer.codes.map(\.page.absoluteString) == [Self.page])
        #expect(command.requests.map(\.arguments) == [["unlock", "--device", "--no-open", "--json"]])
        #expect(await unlock(client(MockCommand([Self.unlocked]))).codes.isEmpty)
    }

    @Test(arguments: [
        ("device_request_denied", VaultError.deviceRequestDenied), ("device_request_expired", .deviceRequestExpired),
        ("network", .network(detail: "It ended.")), ("not_logged_in", .signedOut(detail: "It ended.")),
        ("password_not_saved", .commandFailed(status: 1, detail: "It ended.")),
    ])
    func namesWhyItFailed(_ code: String, _ error: VaultError) async {
        let answer = await unlock(client(MockCommand([Self.waiting(), failure(code, "It ended.")], status: 1)))
        #expect(answer.codes.count == 1)
        #expect(answer.error == error)
    }

    @Test func aWrongLineEndsTheChild() async {
        for line in [Self.waiting(page: "https://example.com/#7KQ2-9XHT-4BDM"), Self.waiting(code: "7kq2"),
                     #"{"status":"pending","userCode":"WDJB-MJHT"}"#, #"{"status":"logged_in"}"#] {
            let command = MockCommand([line], waits: true)
            #expect(await unlock(client(command)).error == .invalidOutput, "\(line)")
            #expect(command.wasCancelled)
        }
    }

    @Test func anOlderCLIIsNotAskedAgain() async {
        let support = knowing()
        let old = client(MockCommand([failure("invalid_option", "Unknown command.")], status: 1), runner: MockRunner { _ in unknownCommand },
                         support: support)
        #expect(old.canOffer(.unlockWithDevice))
        #expect(await unlock(old).error == .unsupportedCLI)
        #expect(!old.canOffer(.unlockWithDevice))
        #expect(old.canOffer(.unlockWithRecoveryCode))
        await #expect(throws: VaultError.unsupportedCLI) { try await old.unlock(withRecoveryCode: SecretValue(syntheticCode)) }
        #expect(!old.canOffer(.unlockWithRecoveryCode))
        #expect(old.canOffer(.unlock))
    }

    @Test func theRecoveryCodeGoesOverStdinOnly() async throws {
        let runner = MockRunner { _ in result(Self.unlocked) }
        try await client(runner: runner).unlock(withRecoveryCode: SecretValue(syntheticCode))
        #expect(runner.requests.map(\.arguments) == [["unlock", "--recovery-code", "--stdin", "--json"]])
        #expect(input(runner.requests[0]) == ["recoveryCode": syntheticCode])
        await #expect(throws: VaultError.recoveryCodeWrong) {
            try await client(runner: MockRunner { _ in refusal("recovery_code_wrong", "x") }).unlock(withRecoveryCode: SecretValue(syntheticCode))
        }
    }

    @Test func resetsThePasswordWithTheKeyOnThisMac() async throws {
        let runner = MockRunner { request in
            request.arguments.contains("--review")
                ? result(#"{"action":\#(ConsentFixtures.texts[11])}"#) : result(#"{"status":"reset"}"#)
        }
        let client = client(runner: runner), new = "Synthetic-Passw0rd"
        try await client.resetPassword(to: SecretValue(new), reviewed: try await client.reviewPasswordReset())
        #expect(runner.requests.map(\.arguments) == [
            ["password", "reset", "--json", "--review"], ["password", "reset", "--json", "--desktop", "--stdin"],
        ])
        #expect(runner.requests[0].standardInput == nil)
        let sent = input(runner.requests[1])
        #expect(sent.keys.sorted() == ["newPassword", "ticket"])
        #expect(sent["newPassword"] == new)
        #expect(ConsentCrypto.isHex(sent["ticket"] ?? "", count: 64))
    }

    @Test func resetsThePasswordWithTheRecoveryCode() async throws {
        let runner = MockRunner { _ in result(#"{"status":"reset"}"#) }
        try await client(runner: runner).resetPassword(to: SecretValue("Synthetic-Passw0rd"), recoveryCode: SecretValue(syntheticCode))
        #expect(runner.requests.map(\.arguments) == [["password", "reset", "--recovery-code", "--stdin", "--json"]])
        #expect(input(runner.requests[0]) == ["newPassword": "Synthetic-Passw0rd", "recoveryCode": syntheticCode])
    }

    @Test func whatWasTypedIsInNoError() async {
        let new = "Synthetic-Passw0rd"
        guard case .passwordReset(let review) = ConsentFixtures.action(11) else { Issue.record("not a reset"); return }
        for code in ["failed", "invalid_option", "network", "other"] {
            let client = client(runner: MockRunner { _ in refusal(code, "Refused \(new) and \(syntheticCode).") })
            let runs: [() async throws -> Void] = [
                { try await client.resetPassword(to: SecretValue(new), reviewed: review) },
                { try await client.resetPassword(to: SecretValue(new), recoveryCode: SecretValue(syntheticCode)) },
            ]
            for (index, run) in runs.enumerated() {
                do {
                    try await run()
                    Issue.record("did not throw")
                } catch {
                    #expect(!"\(error)".contains(new))
                    // The first run never had the code.
                    #expect(index == 0 || !"\(error)".contains(syntheticCode))
                }
            }
        }
    }
}

private actor MockRecoveryClient: RecoveryClient {
    var status = RecoveryStatus(codeCreatedAt: nil)
    var error: VaultError?
    /// The date in the review, when it differs from the status.
    var reviewed: Int?
    private(set) var calls: [String] = []

    func set(_ status: RecoveryStatus) { self.status = status }
    func set(_ error: VaultError?) { self.error = error }
    func setReviewed(_ milliseconds: Int?) { reviewed = milliseconds }

    private var milliseconds: Int? { reviewed ?? status.codeCreatedAt.map { Int($0.timeIntervalSince1970 * 1000) } }

    private func call(_ name: String) throws {
        calls.append(name)
        if let error { throw error }
    }

    func recoveryStatus() async throws -> RecoveryStatus {
        calls.append("status")
        return status
    }

    func reviewNewRecoveryCode() async throws -> ConsentAction.RecoveryCreate {
        calls.append("review create")
        guard case .recoveryCreate(let action) = ConsentFixtures.action(9, ["replacesCreatedAt": milliseconds as Any? ?? NSNull()])
        else { throw VaultError.invalidOutput }
        return action
    }

    func createRecoveryCode(_ reviewed: ConsentAction.RecoveryCreate) async throws -> SecretValue {
        try call("create")
        status = RecoveryStatus(codeCreatedAt: Date(timeIntervalSince1970: 1_800_000_000))
        return SecretValue(syntheticCode)
    }

    func checkRecoveryCode(_ code: SecretValue) async throws { try call("check") }

    func reviewRecoveryCodeRemoval() async throws -> ConsentAction.RecoveryRemove {
        calls.append("review remove")
        guard let milliseconds, case .recoveryRemove(let action) = ConsentFixtures.action(10, ["createdAt": milliseconds])
        else { throw VaultError.noRecoveryCode }
        return action
    }

    func removeRecoveryCode(_ reviewed: ConsentAction.RecoveryRemove) async throws {
        try call("remove")
        status = RecoveryStatus(codeCreatedAt: nil)
    }

    func waitingDevices() async throws -> [WaitingDevice] {
        try call("devices")
        return [WaitingDevice(id: "req_1", name: "Studio Mac")]
    }

    func reviewDevice(withCode code: String) async throws -> ConsentAction.DeviceApprove {
        try call("review device")
        guard case .deviceApprove(let action) = ConsentFixtures.action(12, ["code": code]) else { throw VaultError.invalidOutput }
        return action
    }

    func approveDevice(_ reviewed: ConsentAction.DeviceApprove) async throws { try call("approve \(reviewed.code)") }

    func denyDevice(id: String) async throws { try call("deny \(id)") }
}

@MainActor
@Suite("Recovery store")
struct RecoveryStoreTests {
    @MainActor
    private struct Setup {
        let client = MockRecoveryClient()
        let vault: VaultStore
        let store: RecoveryStore

        init(_ authenticator: any UserAuthenticating = MockAuthenticator(), status: RecoveryStatus = RecoveryStatus(codeCreatedAt: nil)) async {
            let items = MockVaultClient(), client = client
            let vault = VaultStore(makeClient: { items }, authenticator: authenticator, requiresAuthentication: { false })
            self.vault = vault
            store = RecoveryStore(vault: vault, makeClient: { client }, authenticator: authenticator)
            await client.set(status)
            await vault.unlock()
        }

        func until(_ isDone: @MainActor () async -> Bool) async {
            for _ in 0..<100_000 {
                if await isDone() { return }
                await Task.yield()
            }
            Issue.record("it never came")
        }
    }

    @Test func loadsOnceAndForgetsOnALock() async {
        let setup = await Setup(status: RecoveryStatus(codeCreatedAt: created))
        #expect(setup.store.state == .idle)
        await setup.store.load()
        await setup.store.load()
        #expect(setup.store.status?.codeCreatedAt == created)
        #expect(await setup.client.calls == ["status"])
        setup.vault.lock()
        #expect(setup.store.state == .idle)
        await setup.store.load()
        #expect(await setup.client.calls == ["status"])
    }

    @Test func createsACodeAfterTouchID() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(prompt)
        await setup.store.load()
        #expect(try await setup.store.createCode() == SecretValue(syntheticCode))
        #expect(prompt.reasons == ["create a recovery code"])
        #expect(setup.store.hasUnsavedCode)
        #expect(!setup.store.isChanging)
        await setup.until { setup.store.status?.codeCreatedAt != nil }
        setup.vault.lock()
        // The code is off the screen, and nobody has it.
        #expect(setup.store.hasUnsavedCode)
        setup.store.codeWasSaved()
        #expect(!setup.store.hasUnsavedCode)
    }

    @Test func nothingIsCreatedWithoutTheAnswer() async {
        let setup = await Setup(MockAuthenticator(error: .authenticationCancelled))
        await setup.store.load()
        await #expect(throws: VaultError.authenticationCancelled) { _ = try await setup.store.createCode() }
        #expect(await setup.client.calls == ["status", "review create"])
        #expect(!setup.store.hasUnsavedCode)
    }

    @Test func aCodeThatWasReplacedElsewhereIsShownFirst() async {
        let prompt = MockAuthenticator()
        let setup = await Setup(prompt, status: RecoveryStatus(codeCreatedAt: created))
        await setup.store.load()
        await setup.client.setReviewed(1_750_000_000_000)
        await #expect(throws: VaultError.reviewChanged) { _ = try await setup.store.createCode() }
        await #expect(throws: VaultError.reviewChanged) { try await setup.store.removeCode() }
        #expect(prompt.calls == 0)
        #expect(await setup.client.calls == ["status", "review create", "status", "review remove", "status"])
    }

    @Test func aNewCodeThatMayExistIsUnsaved() async {
        for (error, isUnsaved) in [(VaultError.outcomeUnknown, true), (.commandFailed(status: 1, detail: "It may work."), true),
                                   (.reviewChanged, false)] {
            let setup = await Setup()
            await setup.store.load()
            await setup.client.set(error)
            await #expect(throws: error) { _ = try await setup.store.createCode() }
            #expect(setup.store.hasUnsavedCode == isUnsaved)
        }
    }

    @Test func removesTheCode() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(prompt, status: RecoveryStatus(codeCreatedAt: created))
        await setup.store.load()
        try await setup.store.removeCode()
        #expect(prompt.calls == 1)
        #expect(setup.store.status == RecoveryStatus(codeCreatedAt: nil))
        await #expect(throws: VaultError.noRecoveryCode) { try await setup.store.removeCode() }
    }

    @Test func approvesTheDeviceThatWasReviewed() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(prompt)
        #expect(try await setup.store.waitingDevices().map(\.name) == ["Studio Mac"])
        let approval = try await setup.store.reviewDevice(withCode: "7KQ2-9XHT-4BDM")
        #expect(approval.name == "Studio Mac")
        #expect(approval.email == "sam@example.test")
        #expect(prompt.calls == 0)
        try await setup.store.approve(approval)
        #expect(prompt.calls == 1)
        #expect(await setup.client.calls.last == "approve 7KQ2-9XHT-4BDM")
    }

    @Test func deniesWithoutAsking() async throws {
        let prompt = MockAuthenticator()
        let setup = await Setup(prompt)
        let device = try #require(try await setup.store.waitingDevices().first)
        try await setup.store.deny(device)
        #expect(prompt.calls == 0)
        #expect(await setup.client.calls.last == "deny req_1")
        setup.vault.lock()
        await #expect(throws: VaultError.locked) { try await setup.store.deny(device) }
    }

    @Test func aLockWhileItAsksSendsNothing() async {
        let prompt = HeldAuthenticator()
        let setup = await Setup(prompt)
        await setup.store.load()
        let creating = Task { try await setup.store.createCode() }
        await setup.until { await prompt.openPrompts == 1 }
        #expect(setup.store.guarded == .authenticating)
        setup.vault.lock()
        await prompt.answer()
        await #expect(throws: VaultError.locked) { _ = try await creating.value }
        #expect(await setup.client.calls == ["status", "review create"])
        #expect(!setup.store.hasUnsavedCode)
    }
}

@MainActor
@Suite("Vault store: other ways to unlock")
struct OtherUnlockStoreTests {
    @MainActor private final class Pages {
        var opened: [URL] = []
    }

    private func locked(_ authenticator: any UserAuthenticating = MockAuthenticator()) async -> (VaultStore, MockVaultClient) {
        let client = MockVaultClient(listError: .cliLocked(detail: nil))
        let store = VaultStore(makeClient: { client }, authenticator: authenticator, requiresAuthentication: { false })
        await store.unlock()
        return (store, client)
    }

    private func until(_ isDone: @MainActor () async -> Bool) async {
        for _ in 0..<100_000 {
            if await isDone() { return }
            await Task.yield()
        }
        Issue.record("it never came")
    }

    @Test func anotherDeviceUnlocksAndTheListLoads() async {
        let (store, client) = await locked()
        let pages = Pages()
        store.openPage = { pages.opened.append($0) }
        store.startDeviceUnlock()
        store.startDeviceUnlock()
        #expect(store.deviceUnlock == .starting)
        client.deviceUnlocks.yield()
        await until { store.deviceUnlock == .waiting(SignInScript.code) }
        #expect(pages.opened == [SignInScript.code.page])
        #expect(client.deviceUnlocks.started == 1)
        await client.setItems([])
        client.deviceUnlocks.finish()
        await until { store.phase == .ready }
        #expect(store.deviceUnlock == .idle)
    }

    @Test func aRefusalStaysOnTheLockedStack() async {
        let (store, client) = await locked()
        for error in [VaultError.deviceRequestDenied, .deviceRequestExpired] {
            store.startDeviceUnlock()
            client.deviceUnlocks.yield()
            await until { store.deviceUnlock == .waiting(SignInScript.code) }
            client.deviceUnlocks.finish(error)
            await until { store.deviceUnlock == .failed(error) }
            #expect(store.phase == .failed(.cliLocked(detail: nil)))
        }
        store.cancelDeviceUnlock()
        #expect(store.deviceUnlock == .idle)
    }

    @Test func cancelAndALockEndTheChild() async {
        let (store, client) = await locked()
        store.startDeviceUnlock()
        store.cancelDeviceUnlock()
        #expect(store.deviceUnlock == .idle)
        await until { client.deviceUnlocks.ended == client.deviceUnlocks.started }
        store.startDeviceUnlock()
        store.lock()
        #expect(store.deviceUnlock == .idle)
        await until { client.deviceUnlocks.ended == client.deviceUnlocks.started }
    }

    @Test func aCodeUnlocksTheCLI() async throws {
        let (store, client) = await locked()
        await client.setChangeError(.recoveryCodeWrong)
        await #expect(throws: VaultError.recoveryCodeWrong) { try await store.unlockCLI(withRecoveryCode: SecretValue(syntheticCode)) }
        #expect(store.phase == .failed(.cliLocked(detail: nil)))
        await client.setChangeError(nil)
        try await store.unlockCLI(withRecoveryCode: SecretValue(syntheticCode))
        #expect(await client.changes == ["unlock with a code", "unlock with a code"])
    }

    @Test func aResetAsksForTouchIDUnlessThereIsACode() async throws {
        let prompt = MockAuthenticator()
        let (store, client) = await locked(prompt)
        await client.setItems([])
        await store.reload()
        try await store.resetMasterPassword(to: SecretValue("Synthetic-Passw0rd"))
        #expect(prompt.reasons == ["set a new master password without the old one"])
        #expect(await client.reviews == ["reset"])
        try await store.resetMasterPassword(to: SecretValue("Synthetic-Passw0rd"), recoveryCode: SecretValue(syntheticCode))
        #expect(prompt.calls == 1)
        #expect(await client.changes == ["reset password", "reset password with a code"])

        prompt.error = .authenticationCancelled
        await #expect(throws: VaultError.authenticationCancelled) { try await store.resetMasterPassword(to: SecretValue("x")) }
        #expect(await client.changes.count == 2)
        #expect(store.phase == .ready)
    }
}
