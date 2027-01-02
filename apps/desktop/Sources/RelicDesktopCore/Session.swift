import Foundation

/// A step that brings the CLI's session back. An older CLI can only do it in Terminal.
public enum SessionStep: String, Sendable {
    case signIn
    case unlock
    case unlockWithDevice
    case unlockWithRecoveryCode
    /// The first master password of an account.
    case createPassword
}

/// Where an action is that asks for Touch ID or the login password first.
public enum GuardedStep: Equatable, Sendable {
    /// The CLI checks the action and says what it would do. Nothing has changed yet.
    case checking
    case authenticating
    case running
}

/// The CLI's session on this Mac. Every method that throws, throws `VaultError`. The CLI stores the
/// master password. The app only passes on what was typed, over stdin.
public protocol SessionClient: Sendable {
    /// Whether the trusted CLI can do the step for the app. False until the CLI showed which one it is,
    /// which it does before an error about the session is thrown.
    func canOffer(_ step: SessionStep) -> Bool
    /// Starts a sign-in in the browser. Yields the code once, or never when the CLI has a session that the
    /// server accepts, and finishes when the CLI is signed in. Ending the task that reads the stream ends
    /// the child, and then the stream finishes without an error too.
    func signIn() -> AsyncThrowingStream<SignInCode, any Error>
    /// Creates the account's keys with this master password and has the CLI store it. Throws `.invalidInput`
    /// with the CLI's sentence when it refuses the password.
    func createPassword(_ password: SecretValue) async throws
    /// Throws `.typedPasswordIncorrect` for a wrong password.
    func unlock(with password: SecretValue) async throws
    /// Asks another device for the account's key. Yields the code for it once and finishes when the CLI has the
    /// key. Ending the task that reads the stream ends the child, as in `signIn`.
    func unlockWithDevice() -> AsyncThrowingStream<SignInCode, any Error>
    /// Throws `.recoveryCodeInvalid` or `.recoveryCodeWrong` for a code that doesn't open the account.
    func unlock(withRecoveryCode code: SecretValue) async throws
    func signOut() async throws
    /// Throws `.typedPasswordIncorrect` for a wrong current password, and `.invalidInput` with the CLI's
    /// sentence when it refuses the new one.
    func changePassword(from current: SecretValue, to new: SecretValue) async throws
    /// What a new master password without the old one is agreed to for. Changes nothing. Throws
    /// `.unsupportedCLI` on a CLI that has no reset.
    func reviewPasswordReset() async throws -> ConsentAction.PasswordReset
    /// Sets it with the key that the CLI has on this Mac. Authenticate the person first.
    func resetPassword(to new: SecretValue, reviewed: ConsentAction.PasswordReset) async throws
    /// Sets it with the recovery code, which stays valid.
    func resetPassword(to new: SecretValue, recoveryCode: SecretValue) async throws
}

/// What a trusted executable can do about its own session. Kept in memory and by file hash, as
/// `CLIOptionSupport` is: an updated CLI is asked again.
public final class SessionSupport: @unchecked Sendable {
    public static let shared = SessionSupport()

    private let lock = NSLock()
    /// Whether the file answers `whoami --json`. CLI 0.16.1 doesn't, and has none of the steps.
    private var answers: [String: Bool] = [:]
    private var refused: Set<String> = []

    public init() {}

    /// Nil until `whoami --json` ran.
    func answersWhoami(_ executable: ValidatedExecutable) -> Bool? {
        lock.withLock { answers[executable.sha256] }
    }

    func record(answersWhoami: Bool, _ executable: ValidatedExecutable) {
        lock.withLock { answers[executable.sha256] = answersWhoami }
    }

    /// The CLI has no command for this step, or the command lacks an option that the app needs.
    func refuse(_ step: SessionStep, _ executable: ValidatedExecutable) {
        lock.withLock { _ = refused.insert(executable.sha256 + step.rawValue) }
    }

    func canOffer(_ step: SessionStep, _ executable: ValidatedExecutable) -> Bool {
        lock.withLock { answers[executable.sha256] == true && !refused.contains(executable.sha256 + step.rawValue) }
    }
}

enum SessionArguments {
    static let jsonOption = "--json"
    static let unlock = ["password", "unlock", "--stdin", "--json"]
    /// The app opens the page itself, after it looked at the address.
    static let unlockWithDevice = ["unlock", "--device", "--no-open", "--json"]
    static let unlockWithRecoveryCode = ["unlock", "--recovery-code", "--stdin", "--json"]
    static let changePassword = ["password", "change", "--stdin", "--json"]
    static let createPassword = ["password", "set", "--stdin", "--json"]
    static let reviewPasswordReset = ["password", "reset", "--json", "--review"]
    static let resetPassword = ["password", "reset", "--json", "--desktop", "--stdin"]
    static let resetPasswordWithRecoveryCode = ["password", "reset", "--recovery-code", "--stdin", "--json"]
    static let signIn = ["login", "--json"]
    static let changedButNotSaved = "Your master password is changed, but this Mac couldn’t save it. Unlock with the new password."
    static let createdButNotSaved = "Your master password is set, but this Mac couldn’t save it. Enter it to unlock."
    static let keysExist = "This account has a master password already. Enter it to unlock."
    /// The app's own words for a CLI that has the account's keys and no stored password.
    static let unlockNotes: Set<String> = [changedButNotSaved, createdButNotSaved, keysExist]

    /// CLI 0.16.1 has no `--json` here. `--clear-receipts` is never sent: it can fail after the person
    /// was signed out.
    static func signOut(json: Bool) -> [String] {
        ["logout"] + (json ? [jsonOption] : [])
    }
}

extension VaultError {
    /// Why the CLI is locked, when the app knows it: its own sentence about a master password that exists
    /// and that this Mac doesn't hold. The unlock form says it under its field. Nil for a sentence of the
    /// CLI's, which names a command for a terminal.
    public var unlockNote: String? {
        guard case .cliLocked(let detail?) = self, SessionArguments.unlockNotes.contains(detail) else { return nil }
        return detail
    }
}

extension RelicCLIClient: SessionClient {
    public func canOffer(_ step: SessionStep) -> Bool {
        sessionSupport.canOffer(step, trusted)
    }

    public func unlock(with password: SecretValue) async throws {
        do {
            let report = try await sendPasswords(["password": password], to: SessionArguments.unlock, requests: 1,
                                                 formCodes: [])
            guard report.status == "unlocked" else { throw VaultError.outcomeUnknown }
        } catch VaultError.unsupportedCLI {
            sessionSupport.refuse(.unlock, trusted)
            throw VaultError.unsupportedCLI
        }
    }

    public func changePassword(from current: SecretValue, to new: SecretValue) async throws {
        try await saving(new, orSaying: SessionArguments.changedButNotSaved) { naming in
            let report = try await sendPasswords(["currentPassword": current, "newPassword": new],
                                                 to: SessionArguments.changePassword, requests: 2,
                                                 formCodes: ["invalid_option"], naming: naming)
            guard report.status == "changed" else { throw VaultError.outcomeUnknown }
        }
    }

    public func unlock(withRecoveryCode code: SecretValue) async throws {
        do {
            let report = try await sendPasswords(["recoveryCode": code], to: SessionArguments.unlockWithRecoveryCode,
                                                 requests: 2, formCodes: [])
            guard report.status == "unlocked" else { throw VaultError.outcomeUnknown }
        } catch VaultError.unsupportedCLI {
            sessionSupport.refuse(.unlockWithRecoveryCode, trusted)
            throw VaultError.unsupportedCLI
        }
    }

    public func reviewPasswordReset() async throws -> ConsentAction.PasswordReset {
        let action = try await review(SessionArguments.reviewPasswordReset, timeout: limits.timeout(requests: 1))
        guard let action else { throw VaultError.unsupportedCLI }
        guard case .passwordReset(let reset) = action else { throw VaultError.invalidOutput }
        return reset
    }

    public func resetPassword(to new: SecretValue, reviewed: ConsentAction.PasswordReset) async throws {
        guard !new.isEmpty else { throw VaultError.invalidInput("Enter your new master password.") }
        try await saving(new, orSaying: SessionArguments.changedButNotSaved) { naming in
            let result = try await consented(
                SessionArguments.resetPassword, for: .passwordReset(reviewed), with: ["newPassword": new],
                timeout: limits.timeout(requests: 4), outputLimit: limits.changeOutputLimit,
                formCodes: ["invalid_option"], naming: naming)
            guard try changeReport(result).status == "reset" else { throw VaultError.outcomeUnknown }
        }
    }

    public func resetPassword(to new: SecretValue, recoveryCode: SecretValue) async throws {
        try await saving(new, orSaying: SessionArguments.changedButNotSaved) { naming in
            let report = try await sendPasswords(["newPassword": new, "recoveryCode": recoveryCode],
                                                 to: SessionArguments.resetPasswordWithRecoveryCode, requests: 4,
                                                 formCodes: ["invalid_option"], naming: naming)
            guard report.status == "reset" else { throw VaultError.outcomeUnknown }
        }
    }

    public func createPassword(_ password: SecretValue) async throws {
        do {
            try await saving(password, orSaying: SessionArguments.createdButNotSaved) { naming in
                // The account twice, around the wait for the password, and the new keys.
                let report = try await sendPasswords(
                    ["password": password], to: SessionArguments.createPassword, requests: 3,
                    formCodes: ["invalid_option"]
                ) { error in
                    error.code == "keys_exist" ? .cliLocked(detail: SessionArguments.keysExist) : naming(error)
                }
                guard report.status == "created" else { throw VaultError.outcomeUnknown }
            }
        } catch VaultError.unsupportedCLI {
            sessionSupport.refuse(.createPassword, trusted)
            throw VaultError.unsupportedCLI
        }
    }

    /// `send` gives the account a new password. When the CLI did that and only couldn't keep the password on
    /// this Mac, unlocking with it makes up for that. If that fails too, the window asks for the password.
    /// The CLI's sentence names a command for a terminal, so the app says it in its own words.
    private func saving(_ password: SecretValue, orSaying sentence: String,
                        _ send: (_ naming: (ErrorBody) -> VaultError?) async throws -> Void) async throws {
        do {
            try await send { $0.code == "password_not_saved" ? .cliLocked(detail: sentence) : nil }
        } catch let VaultError.cliLocked(detail) where detail == sentence {
            do {
                try await unlock(with: password)
            } catch {
                throw VaultError.cliLocked(detail: sentence)
            }
        }
    }

    public func signOut() async throws {
        let option = SessionArguments.jsonOption
        let result: CommandResult
        do {
            result = try await execute(
                preferring: [option], timeout: limits.timeout(requests: 1), outputLimit: limits.changeOutputLimit
            ) { SessionArguments.signOut(json: $0.contains(option)) }
        } catch VaultError.timedOut, VaultError.outputTooLarge {
            throw VaultError.outcomeUnknown
        }
        // The window shows "Signed out" next, and has to know then what this CLI can do. Without a
        // session `whoami` asks the server for nothing.
        await learnSessionSupport()
        // The text of an older CLI isn't read. Its exit status is the answer.
        guard result.status != 0 || support.mayAccept(option, trusted) else { return }
        let report = try await report { result }
        guard let status = report.status, ["logged_out", "not_logged_in"].contains(status) else {
            throw VaultError.outcomeUnknown
        }
    }

    /// Sends typed passwords, or a recovery code, as one JSON document on stdin. A wrong one is about what was typed here and
    /// not about the session, so it gets an error that closes nothing.
    func sendPasswords(_ passwords: [String: SecretValue], to arguments: [String], requests: Int,
                               formCodes: Set<String>,
                               naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> ChangeReport {
        guard passwords.values.allSatisfy({ !$0.isEmpty }) else {
            throw VaultError.invalidInput(passwords["recoveryCode"]?.isEmpty == true
                ? "Enter your recovery code." : "Enter your master password.")
        }
        guard var payload = try? JSONEncoder().encode(passwords.mapValues { $0.reveal() }) else {
            throw VaultError.invalidInput("The password couldn't be encoded.")
        }
        return try await Self.overwriting(&payload) { input in
            try await report(redacting: passwords.values.map { $0.reveal() }, formCodes: formCodes, naming: { error in
                // CLI 0.16.1 has no code for it, only this sentence.
                error.code == "password_incorrect" || (error.code == "failed" && error.message == "Incorrect password.")
                    ? .typedPasswordIncorrect : naming(error)
            }) {
                try await execute(arguments: arguments, input: input, timeout: limits.timeout(requests: requests),
                                  outputLimit: limits.changeOutputLimit)
            }
        }
    }

    /// Fills the buffer with zeros when `body` returns or throws.
    static func overwriting<Value>(_ buffer: inout Data, _ body: (Data) async throws -> Value) async rethrows -> Value {
        defer { buffer.resetBytes(in: 0..<buffer.count) }
        return try await body(buffer)
    }
}
