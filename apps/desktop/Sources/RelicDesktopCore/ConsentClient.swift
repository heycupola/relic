import Foundation

/// Commands that need a person. The app shows what `--review` prints, asks for Touch ID or the login
/// password, and then runs the command with a ticket for exactly that action.
extension RelicCLIClient {
    static let jsonOption = "--json"
    static let reviewOption = "--review"
    static let desktopOption = "--desktop"

    /// What the person is asked to agree to. Changes nothing. `arguments` have `--review --json`.
    /// Throws `.unsupportedCLI` when the CLI has no review for this command.
    func review(_ arguments: [String], timeout: TimeInterval) async throws -> ConsentAction {
        let result = try await executeConfirmable(arguments, option: Self.reviewOption, timeout: timeout,
                                                  outputLimit: ConsentProtocol.maxMessageBytes)
        guard result.status == 0 else {
            throw Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout)
        }
        guard result.stdout.count <= ConsentProtocol.maxMessageBytes, let action = try? ConsentAction(review: result.stdout)
        else { throw VaultError.invalidOutput }
        return action
    }

    /// Runs a command for an action that the person confirmed just now. `arguments` have
    /// `--desktop --stdin --json`. Authenticate the person first, every time.
    ///
    /// The ticket is made for the process that was started, reaches it over stdin, and is gone when the
    /// command ends. `.reviewChanged` means that the CLI found another action than this one.
    ///
    /// With `changes`, an end that says nothing is `.outcomeUnknown`. A command that only reads passes false.
    func consented(_ arguments: [String], for action: ConsentAction, timeout: TimeInterval,
                   outputLimit: Int, changes: Bool = true) async throws -> CommandResult {
        guard let tickets else { throw VaultError.confirmationFailed }
        let round = tickets.round
        let issued = IssuedTicket()
        defer { if let digest = issued.digest { tickets.remove(ticketDigest: digest) } }

        let run = { () async throws -> CommandResult in
            try await executeConfirmable(arguments, option: Self.desktopOption, timeout: timeout,
                                         outputLimit: outputLimit) { processID in
                guard let ticket = tickets.issue(for: action, processID: processID, validFor: timeout, in: round)
                else { return nil }
                issued.digest = ConsentCrypto.digest(ticket)
                return Data(#"{"ticket":"\#(ticket)"}"#.utf8)
            }
        }
        var result = changes ? try await started(run) : try await run()
        do {
            if changes {
                try requireChange(result)
            } else if result.status != 0 {
                throw Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout)
            }
        } catch {
            // The output can hold a value also when the command failed.
            result.stdout.resetBytes(in: 0..<result.stdout.count)
            // The app locked before the ticket was made. The CLI then complains about its input.
            if issued.digest == nil, case VaultError.commandFailed = error { throw VaultError.confirmationFailed }
            throw error
        }
        return result
    }

    /// Remembers for each command whether this file refused its option: `--review` of one command says
    /// nothing about another one.
    private func executeConfirmable(_ arguments: [String], option: String, timeout: TimeInterval, outputLimit: Int,
                                    lateInput: (@Sendable (Int32) -> Data?)? = nil) async throws -> CommandResult {
        let remembered = (arguments.prefix { !$0.hasPrefix("-") } + [option]).joined(separator: " ")
        guard support.mayAccept(remembered, trusted) else { throw VaultError.unsupportedCLI }
        let result = try await execute(arguments: arguments, input: nil, timeout: timeout, outputLimit: outputLimit,
                                       lateInput: lateInput)
        // CLI 0.16.1 names the first option that it doesn't know, which is `--json`. No CLI has the other
        // one without it.
        if Self.rejectsOption(option, result) || Self.rejectsOption(Self.jsonOption, result) {
            support.reject(remembered, trusted)
            throw VaultError.unsupportedCLI
        }
        return result
    }

    /// Written on the runner's thread and read after the run.
    private final class IssuedTicket: @unchecked Sendable {
        private let lock = NSLock()
        private var value: String?

        var digest: String? {
            get { lock.withLock { value } }
            set { lock.withLock { value = newValue } }
        }
    }
}

// MARK: The two commands

extension RelicCLIClient {
    public func reviewAccess(_ id: String, for duration: AccessDuration?) async throws -> ConsentAction.AccessApprove {
        let action = try await review(ProjectArguments.reviewAccess(id, duration: duration),
                                      timeout: limits.timeout(requests: 6))
        guard case .accessApprove(let request) = action, request.requestId == id,
              duration == nil || request.durationMs == duration?.milliseconds
        else { throw VaultError.invalidOutput }
        return request
    }

    public func approveAccess(_ review: ConsentAction.AccessApprove, for duration: AccessDuration?) async throws -> Date {
        struct Answer: Decodable {
            let id: String
            let status: String
            let projectId: String
            let environment: String
            let folder: String?
            let keys: [String]
            let allKeys: Bool
            let expiresAt: String
        }
        let result = try await consented(ProjectArguments.approveAccess(review.requestId, duration: duration),
                                         for: .accessApprove(review), timeout: limits.timeout(requests: 6),
                                         outputLimit: limits.peopleOutputLimit)
        guard let answer = try? CLIDocument.decode(Answer.self, from: result.stdout, maxBytes: limits.peopleOutputLimit),
              answer.id == review.requestId, answer.status == "approved", answer.projectId == review.projectId,
              answer.environment == review.environment, answer.folder == review.folder, answer.keys == review.keys,
              answer.allKeys == review.allKeys, let end = try? CLIDocument.date(answer.expiresAt)
        else { throw VaultError.outcomeUnknown }
        return end
    }

    public func value(ofField field: String, item id: String, revision: Int) async throws -> SecretValue {
        struct Answer: Decodable {
            let id: String
            let field: String
            let revision: Int
            let value: String
        }
        let action = ConsentAction.vaultReveal(.init(itemId: id, field: field, revision: revision))
        var result = try await consented(VaultArguments.reveal(field, of: id), for: action,
                                         timeout: limits.timeout(requests: 3), outputLimit: limits.valueOutputLimit,
                                         changes: false)
        // The output gets no second name, as in `secretValue`.
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        guard let answer = try? CLIDocument.decode(Answer.self, from: result.stdout, maxBytes: limits.valueOutputLimit),
              answer.id == id, answer.field == field, answer.revision == revision
        else { throw VaultError.invalidOutput }
        return SecretValue(answer.value)
    }
}
