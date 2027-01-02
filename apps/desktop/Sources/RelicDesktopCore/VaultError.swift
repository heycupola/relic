import Foundation

/// What a command looked for and didn't find.
public enum MissingObject: String, CaseIterable, Sendable {
    case project
    case environment
    case folder
    case secret
    /// An item of the vault.
    case item
    /// An earlier version of a secret.
    case version
    /// An access request. Also one that was decided, withdrawn or expired by now.
    case request
    case collaborator
    /// A member who can't get the project key: not waiting any more, or without keys of their own.
    case waitingMember = "waiting member"
    case allowedEmail = "allowed email"
    case environmentShare = "environment share"
    case serviceAccount = "service account"
    case preview
}

public enum VaultError: Error, Equatable, Sendable {
    case notConfigured
    case untrustedExecutable(ExecutableTrustError)
    case launchFailed
    case timedOut
    case outputTooLarge
    case invalidOutput
    case signedOut(detail: String?)
    /// The CLI has no master password to decrypt with, or says that it is locked.
    case cliLocked(detail: String?)
    /// The stored master password doesn't decrypt the account's keys.
    case passwordIncorrect(detail: String?)
    case noKeys(detail: String?)
    case network(detail: String?)
    case unsupportedCLI
    /// Nothing happened yet. `price` is the CLI's sentence, for the person to confirm.
    case paymentConfirmationNeeded(price: String)
    case notFound(MissingObject, detail: String?)
    case protectedEnvironment(detail: String?)
    case readOnly(detail: String?)
    /// Relic refused the request. 0 when it didn't say how long to wait.
    case rateLimited(retryAfterSeconds: Int)
    /// The plan doesn't cover it, one of its limits is reached, or there is no active plan.
    case planRequired(detail: String?, upgradeURL: URL?)
    /// A change was sent and its answer is missing or unreadable, so it may have been made.
    case outcomeUnknown
    /// The secret exists, or might exist, and the caller didn't ask to replace it.
    case replacementNotConfirmed(String)
    case busy
    case commandFailed(status: Int32, detail: String?)
    case authenticationCancelled
    case authenticationFailed
    case authenticationUnavailable
    case invalidInput(String)
    case locked
    /// The master password that was just typed is wrong. Not about the session, unlike `.passwordIncorrect`.
    case typedPasswordIncorrect
    /// The vault item has another revision than the one that was edited.
    case itemChanged
    /// The place of a new link has the variable already. Nothing happened yet.
    case linkWouldReplace(variable: String, place: String)
    /// The CLI and this app couldn't agree that the person confirmed the action. Nothing happened.
    case confirmationFailed
    /// What the person looked at isn't what the CLI found. Nothing happened. Load it again.
    case reviewChanged
    case signInDenied
    /// Nobody approved the sign-in while its code was valid.
    case signInExpired
    /// What was typed can't be any recovery code.
    case recoveryCodeInvalid
    /// A recovery code that doesn't open this account's keys.
    case recoveryCodeWrong
    /// The account has no recovery code.
    case noRecoveryCode
    /// Another device refused to unlock the CLI.
    case deviceRequestDenied
    /// Nobody answered the request to unlock this or another device while its code was valid.
    case deviceRequestExpired
    /// No device that waits has the typed code.
    case deviceCodeMismatch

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
        case .passwordIncorrect: "Stored password doesn't work"
        case .noKeys: "No encryption keys"
        case .network: "Couldn't reach Relic"
        case .unsupportedCLI: "CLI update needed"
        case .paymentConfirmationNeeded: "Confirm the price"
        case .notFound(.request, _): "Request no longer open"
        case .notFound(let object, _): "\(object.rawValue.prefix(1).uppercased())\(object.rawValue.dropFirst()) not found"
        case .protectedEnvironment: "Protected environment"
        case .readOnly: "Read-only"
        case .rateLimited: "Too many requests"
        case .planRequired: "Plan required"
        case .outcomeUnknown: "Check whether it worked"
        case .replacementNotConfirmed: "Replace the secret?"
        case .busy: "Still working"
        case .commandFailed: "The Relic CLI reported an error"
        case .authenticationCancelled: "Unlock cancelled"
        case .authenticationFailed: "Couldn't verify it's you"
        case .authenticationUnavailable: "Device authentication unavailable"
        case .invalidInput: "Check the form"
        case .locked: "Locked"
        case .typedPasswordIncorrect: "Incorrect password"
        case .itemChanged: "Changed elsewhere"
        case .linkWouldReplace: "The variable exists"
        case .confirmationFailed: "Not confirmed"
        case .reviewChanged: "Changed since you looked"
        case .signInDenied: "Sign-in denied"
        case .signInExpired, .deviceRequestExpired: "Code expired"
        case .recoveryCodeInvalid, .recoveryCodeWrong: "Recovery code not accepted"
        case .noRecoveryCode: "No recovery code"
        case .deviceRequestDenied: "Request denied"
        case .deviceCodeMismatch: "No device has this code"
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
            "The CLI's response didn't match the expected format. Your CLI may be too old or too new for this app."
        case .signedOut(let detail):
            detail ?? "Run `relic login` in Terminal, then reload."
        case .cliLocked(let detail):
            detail ?? "Unlock the Relic CLI in Terminal, then reload."
        case .unsupportedCLI:
            "This relic executable is too old for this. Update the Relic CLI and trust it again."
        case .passwordIncorrect(let detail):
            detail ?? "Run `relic` in Terminal and enter your master password, then try again."
        case .noKeys(let detail):
            detail ?? "Run `relic` in Terminal to set up your encryption keys, then try again."
        case .network(let detail):
            detail ?? "Check your network connection and try again."
        case .paymentConfirmationNeeded(let price):
            price
        case .notFound(.request, let detail):
            detail ?? "The request is no longer open. Reload to see what changed."
        case .notFound(.waitingMember, let detail):
            detail ?? "They are no longer waiting, or have no master password yet."
        case .notFound(.allowedEmail, let detail):
            detail ?? "This email was already removed."
        case .notFound(.environmentShare, let detail):
            detail ?? "This share no longer exists."
        case .notFound(.preview, let detail):
            detail ?? "This preview no longer exists."
        case .notFound(let object, let detail):
            detail ?? "The \(object.rawValue) no longer exists. Reload to see what changed."
        case .protectedEnvironment(let detail):
            detail ?? "This environment is protected. Reading a value needs a grant that covers it."
        case .readOnly(let detail):
            detail ?? "You can't make changes here."
        case .rateLimited(let seconds):
            "Relic got too many requests. Try again \(Self.waiting(seconds))."
        case .planRequired(let detail, _):
            detail ?? "Your plan doesn't cover this."
        case .outcomeUnknown:
            "The Relic CLI didn't confirm the change, so it may have been made. Look at the list before you try again."
        case .replacementNotConfirmed(let reason):
            reason
        case .busy:
            "Wait until the last change is finished."
        case .commandFailed(let status, let detail):
            detail ?? "The command exited with status \(status)."
        case .authenticationCancelled:
            "Unlock again when you're ready."
        case .authenticationFailed:
            "Touch ID or your login password wasn't accepted."
        case .authenticationUnavailable:
            "This Mac has no Touch ID and no login password. Set a login password in System Settings, then try again."
        case .invalidInput(let reason):
            reason
        case .locked:
            "Unlock the vault list first."
        case .typedPasswordIncorrect:
            "The master password wasn’t accepted."
        case .itemChanged:
            "The item was changed on another device. Save again to change it anyway."
        case .linkWouldReplace(let variable, let place):
            "\(place) already has \(variable). Your personal runs would get the vault’s value instead."
        case .confirmationFailed:
            "Relic Desktop and the Relic CLI couldn’t confirm this with each other. Nothing was done. Try again."
        case .reviewChanged:
            "This changed while you looked at it. Nothing was done."
        case .signInDenied:
            "The sign-in was denied in the browser."
        case .signInExpired:
            "The code expired. Sign in again."
        case .recoveryCodeInvalid:
            "This isn’t a recovery code. Check it for a typing mistake."
        case .recoveryCodeWrong:
            "This code doesn’t open your account. A newer one may have replaced it."
        case .noRecoveryCode:
            "This account has no recovery code."
        case .deviceRequestDenied:
            "The other device denied the request."
        case .deviceRequestExpired:
            "The code expired. Ask for a new one."
        case .deviceCodeMismatch:
            "No waiting device has this code. Check it on the other device, where it may have expired."
        }
    }

    private static func waiting(_ seconds: Int) -> String {
        switch seconds {
        case ...0: "in a moment"
        case 1: "in 1 second"
        default: "in \(seconds) seconds"
        }
    }
}

extension VaultError {
    /// One or two sentences for a place that already says what failed. Never the title, and without
    /// the link and its lead-in when the CLI's sentence carried one: `dashboardLink` has it.
    public var brief: String {
        switch self {
        case .timedOut:
            "The Relic CLI timed out."
        case .network(detail: nil):
            "Couldn’t reach Relic. Check your network connection."
        case .invalidOutput, .outputTooLarge:
            "The Relic CLI gave an unexpected response."
        case .unsupportedCLI:
            "This needs a newer Relic CLI. Update it and trust it again."
        case .typedPasswordIncorrect:
            "Incorrect password."
        default:
            if let rest = link?.rest, !rest.isEmpty { rest } else { message }
        }
    }

    /// Set when the CLI named a page to choose or change a plan, or its sentence carried a link to one.
    /// The link of a sentence is https://withrelic.com/dashboard when it is on another site.
    public var dashboardLink: URL? {
        if case .planRequired(_, let upgradeURL?) = self { return upgradeURL }
        return link?.url
    }

    /// Nothing will work until the person does something outside of the lists.
    public var isAboutSession: Bool {
        switch self {
        case .signedOut, .cliLocked, .passwordIncorrect, .noKeys, .launchFailed, .notConfigured, .untrustedExecutable:
            true
        case .timedOut, .outputTooLarge, .invalidOutput, .network, .unsupportedCLI, .paymentConfirmationNeeded,
             .notFound, .protectedEnvironment, .readOnly, .rateLimited, .planRequired, .outcomeUnknown,
             .replacementNotConfirmed, .busy, .commandFailed, .authenticationCancelled, .authenticationFailed,
             .authenticationUnavailable, .invalidInput, .locked, .typedPasswordIncorrect, .itemChanged,
             .linkWouldReplace, .confirmationFailed, .reviewChanged, .signInDenied, .signInExpired,
             .recoveryCodeInvalid, .recoveryCodeWrong, .noRecoveryCode, .deviceRequestDenied, .deviceRequestExpired,
             .deviceCodeMismatch:
            false
        }
    }

    /// The change may have been made, or something it needs is gone.
    var leavesListsInDoubt: Bool {
        switch self {
        case .outcomeUnknown, .timedOut, .outputTooLarge, .invalidOutput, .network, .notFound, .replacementNotConfirmed,
             .commandFailed(_, detail: nil):
            true
        default:
            false
        }
    }

    /// Something that a list shows is gone or different. Also a command that changes nothing can find that out.
    var saysListsAreOld: Bool {
        switch self {
        case .notFound, .itemChanged, .reviewChanged: true
        default: false
        }
    }

    private var link: DashboardLink? { cliSentence.flatMap(DashboardLink.init) }

    private var cliSentence: String? {
        switch self {
        case .signedOut(let detail), .cliLocked(let detail), .passwordIncorrect(let detail), .noKeys(let detail),
             .network(let detail), .notFound(_, let detail), .protectedEnvironment(let detail), .readOnly(let detail),
             .planRequired(let detail, _), .commandFailed(_, let detail):
            detail
        // A sheet's refusal is the CLI's sentence too. The app's own sentences have no link.
        case .invalidInput(let detail):
            detail
        default:
            nil
        }
    }

    /// The same words whether the loaded list or the CLI found the secret.
    static func secretExists(_ key: ListedName) -> VaultError {
        .replacementNotConfirmed("\(key.display) already exists here. Its old value stays in the history.")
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
            "The executable changed since you trusted it, for example after an update. Trust it again."
        }
    }
}
