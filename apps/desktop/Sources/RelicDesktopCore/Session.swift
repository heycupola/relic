import Foundation

/// A step that brings the CLI's session back. An older CLI can only do it in Terminal.
public enum SessionStep: String, Sendable {
    case signIn
    case unlock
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
    /// Throws `.typedPasswordIncorrect` for a wrong password.
    func unlock(with password: SecretValue) async throws
    func signOut() async throws
    /// Throws `.typedPasswordIncorrect` for a wrong current password, and `.invalidInput` with the CLI's
    /// sentence when it refuses the new one.
    func changePassword(from current: SecretValue, to new: SecretValue) async throws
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
    static let changePassword = ["password", "change", "--stdin", "--json"]
    static let changedButNotSaved = "Your master password is changed, but this Mac couldn't save it. Unlock with the new password."

    /// CLI 0.16.1 has no `--json` here. `--clear-receipts` is never sent: it can fail after the person
    /// was signed out.
    static func signOut(json: Bool) -> [String] {
        ["logout"] + (json ? [jsonOption] : [])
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
        do {
            let report = try await sendPasswords(["currentPassword": current, "newPassword": new],
                                                 to: SessionArguments.changePassword, requests: 2,
                                                 formCodes: ["invalid_option"], naming: Self.passwordNotSaved)
            guard report.status == "changed" else { throw VaultError.outcomeUnknown }
        } catch let VaultError.cliLocked(detail) where detail == SessionArguments.changedButNotSaved {
            // The password is changed, and only this Mac lacks it. The CLI saves it when it unlocks.
            do {
                try await unlock(with: new)
            } catch {
                throw VaultError.cliLocked(detail: SessionArguments.changedButNotSaved)
            }
        }
    }

    /// The CLI did what it was asked and couldn't keep the password. Its sentence names a command for a
    /// terminal, so the app says it in its own words.
    static func passwordNotSaved(_ error: ErrorBody) -> VaultError? {
        error.code == "password_not_saved" ? .cliLocked(detail: SessionArguments.changedButNotSaved) : nil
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

    /// Sends typed passwords as one JSON document on stdin. A wrong one is about what was typed here and
    /// not about the session, so it gets an error that closes nothing.
    private func sendPasswords(_ passwords: [String: SecretValue], to arguments: [String], requests: Int,
                               formCodes: Set<String>,
                               naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> ChangeReport {
        guard passwords.values.allSatisfy({ !$0.isEmpty }) else {
            throw VaultError.invalidInput("Enter your master password.")
        }
        guard var payload = try? JSONEncoder().encode(passwords.mapValues { $0.reveal() }) else {
            throw VaultError.invalidInput("The password couldn't be encoded.")
        }
        defer { payload.resetBytes(in: 0..<payload.count) }
        return try await report(redacting: passwords.values.map { $0.reveal() }, formCodes: formCodes, naming: { error in
            // CLI 0.16.1 has no code for it, only this sentence.
            error.code == "password_incorrect" || (error.code == "failed" && error.message == "Incorrect password.")
                ? .typedPasswordIncorrect : naming(error)
        }) {
            try await execute(arguments: arguments, input: payload, timeout: limits.timeout(requests: requests),
                              outputLimit: limits.changeOutputLimit)
        }
    }
}
