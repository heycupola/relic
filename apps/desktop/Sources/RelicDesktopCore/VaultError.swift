import Foundation

public enum VaultError: Error, Equatable, Sendable {
    case notConfigured
    case untrustedExecutable(ExecutableTrustError)
    case launchFailed
    case timedOut
    case outputTooLarge
    case invalidOutput
    case signedOut(detail: String?)
    case cliLocked(detail: String?)
    case unsupportedCLI
    case commandFailed(status: Int32, detail: String?)
    case authenticationCancelled
    case authenticationFailed
    case authenticationUnavailable
    case invalidInput(String)
    case locked

    public var title: String {
        switch self {
        case .notConfigured: "Relic CLI not configured"
        case .untrustedExecutable: "Relic CLI needs review"
        case .launchFailed: "Couldn't start the Relic CLI"
        case .timedOut: "The Relic CLI timed out"
        case .outputTooLarge: "Unexpectedly large response"
        case .invalidOutput: "Unexpected response"
        case .signedOut: "Signed out"
        case .cliLocked: "The CLI is locked"
        case .unsupportedCLI: "CLI update needed"
        case .commandFailed: "The Relic CLI reported an error"
        case .authenticationCancelled: "Unlock cancelled"
        case .authenticationFailed: "Couldn't verify it's you"
        case .authenticationUnavailable: "Device authentication unavailable"
        case .invalidInput: "Check the form"
        case .locked: "Locked"
        }
    }

    public var message: String {
        switch self {
        case .notConfigured:
            "Choose the trusted relic executable in Settings."
        case .untrustedExecutable(let reason):
            reason.message
        case .launchFailed:
            "The trusted executable could not be started. Check that it still exists and is executable."
        case .timedOut:
            "The command was stopped after its time limit. Check your network connection and try again."
        case .outputTooLarge:
            "The command produced more output than allowed and was stopped."
        case .invalidOutput:
            "The CLI's response didn't match the expected vault list format. Your CLI may be too old or too new for this app."
        case .signedOut(let detail):
            detail ?? "Run `relic login` in Terminal, then reload."
        case .cliLocked(let detail):
            detail ?? "Unlock the Relic CLI in Terminal, then reload."
        case .unsupportedCLI:
            "This relic executable has no `vault` command. Update the Relic CLI and trust it again."
        case .commandFailed(let status, let detail):
            detail ?? "The command exited with status \(status)."
        case .authenticationCancelled:
            "Unlock again when you're ready."
        case .authenticationFailed:
            "Touch ID or your login password wasn't accepted."
        case .authenticationUnavailable:
            "Set a login password or Touch ID to use device authentication, or turn it off in Settings."
        case .invalidInput(let reason):
            reason
        case .locked:
            "Unlock the vault list first."
        }
    }
}

public enum ExecutableTrustError: Error, Equatable, Sendable {
    case notAbsolute
    case unsafePathComponents
    case notFound
    case notRegularFile
    case notExecutable
    case unsafeOwner(String)
    case writableByOthers(String)
    case setIDBit
    case tooLarge
    case unreadable
    case changedSinceTrusted

    public var message: String {
        switch self {
        case .notAbsolute:
            "Use an absolute path such as /opt/homebrew/bin/relic. Relative paths and PATH lookups aren't allowed."
        case .unsafePathComponents:
            "The path can't contain '.', '..', '~', empty components or control characters."
        case .notFound:
            "No file exists at that path."
        case .notRegularFile:
            "The path doesn't point to a regular file."
        case .notExecutable:
            "The file isn't executable."
        case .unsafeOwner(let path):
            "\(path) must be owned by you or by root."
        case .writableByOthers(let path):
            "\(path) can be modified by other users."
        case .setIDBit:
            "Executables with setuid or setgid bits aren't allowed."
        case .tooLarge:
            "The file is larger than the allowed size."
        case .unreadable:
            "The file couldn't be read for fingerprinting."
        case .changedSinceTrusted:
            "The executable changed since you trusted it (for example after an update). Review it in Settings and trust it again."
        }
    }
}
