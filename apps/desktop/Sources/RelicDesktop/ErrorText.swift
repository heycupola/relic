import Foundation
import RelicDesktopCore

/// The app's own words for the CLI's sentences that it knows. The CLI wrote them for a terminal,
/// and some name a command to run. Everything it doesn't know is `error.brief`.
enum ErrorText {
    /// What a name is given to in the name sheet.
    enum Named {
        case environment(project: String)
        case folder(environment: String)
        case project
    }

    static func naming(_ error: VaultError, _ named: Named) -> String {
        let sentence = error.brief
        if has(sentence, "name is required") {
            return "Use at least one letter from A to Z or a digit in the name."
        }
        let sameName = "Names that differ only in capitals or punctuation count as the same."
        switch named {
        case .environment(let project) where has(sentence, "identifier already exists"):
            return "\(project) already has an environment with this name. \(sameName)"
        case .project where has(sentence, "identifier already exists"):
            return "You already have a project with this name. \(sameName)"
        case .folder(let environment) where has(sentence, "folder with this name already exists"):
            return "\(environment) already has a folder with this name."
        case .environment, .folder, .project:
            return sentence
        }
    }

    /// Why an environment or a folder wasn't deleted.
    static func deleting(_ error: VaultError) -> String {
        let sentence = error.brief
        if has(sentence, "with active secrets") || has(sentence, "folder that contains secrets") {
            return "It still has secrets. Delete them first."
        }
        if has(sentence, "with active folders") {
            return "It still has folders. Delete them first."
        }
        if has(sentence, "owner can delete a protected environment") {
            return "Only the project’s owner can delete a protected environment."
        }
        return sentence
    }

    /// Why a project wasn't archived.
    static func archiving(_ error: VaultError) -> String {
        let sentence = error.brief
        if let count = number(in: sentence, before: " active share(s)") {
            return "It has \(Plural.count(count, "active share")). Revoke \(count == 1 ? "it" : "them") first."
        }
        if let count = number(in: sentence, before: " active service account(s)") {
            return "It has \(Plural.count(count, "active service account")). Revoke \(count == 1 ? "it" : "them") first."
        }
        return sentence
    }

    /// Why New Secret or Edit Value didn't save. `environment` is the environment's name.
    static func saving(_ error: VaultError, environment: String) -> String {
        let sentence = error.brief
        if has(sentence, "project key changed") {
            return "The project key changed while you were typing. Nothing was saved. Save again to use the new key."
        }
        if has(sentence, "Maximum 1024 secrets") {
            return "\(environment) already has 1,024 secrets, which is the most an environment can hold."
        }
        return sentence
    }

    /// Why an export didn't run. `place` is the environment, with its folder. The CLI's sentence about a
    /// protected environment is a command to run. Nil for an error that has no sentence of its own here.
    static func exporting(_ error: VaultError, _ place: String) -> String? {
        guard case .protectedEnvironment = error else { return nil }
        return "\(place) is protected. An export needs a grant for all secrets in it. Choose Request Access… on one of them."
    }

    /// Why a step failed that does no harm when it runs twice: an unlock of the CLI, a first master
    /// password, a sign-out, the CLI's telemetry setting. The general words for an answer that
    /// never came point at a list, and these places have none.
    static func repeatable(_ error: VaultError) -> String {
        error == .outcomeUnknown ? "The Relic CLI didn’t answer. Try again." : error.brief
    }

    /// Why a value wasn't shown or copied, without the words for what was asked. Nil for an error
    /// that has no sentence of its own here. The names are the secret's place: its key, its folder
    /// when it is in one, its environment and its project.
    static func missing(_ error: VaultError, key: String, folder: String?, environment: String,
                        project: String) -> String? {
        switch error {
        case .notFound(.secret, _):
            let place = folder.map { "\(environment)/\($0)" } ?? environment
            return "\(key) is no longer in \(place). Reload to see what changed."
        case .notFound(.environment, _):
            return "\(environment) is no longer in \(project). Reload to see what changed."
        case .notFound(.folder, _):
            guard let folder else { return nil }
            return "\(folder) is no longer in \(environment). Reload to see what changed."
        case .authenticationFailed:
            return "Touch ID or your login password wasn’t accepted."
        default:
            return nil
        }
    }

    private static func has(_ sentence: String, _ part: String) -> Bool {
        sentence.range(of: part, options: .caseInsensitive) != nil
    }

    /// The number that stands right before `suffix`, as in "with 2 active share(s)".
    private static func number(in sentence: String, before suffix: String) -> Int? {
        guard let end = sentence.range(of: suffix, options: .caseInsensitive)?.lowerBound else { return nil }
        let digits = sentence[..<end].reversed().prefix { $0.isASCII && $0.isNumber }
        return Int(String(digits.reversed()))
    }
}
