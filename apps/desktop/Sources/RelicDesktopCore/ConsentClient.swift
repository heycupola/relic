import Foundation

/// How a command is run that a newer CLI refuses without the person's consent.
enum ConsentMode {
    /// As every CLI before the consent runs it.
    case plain
    case review
    /// Reads the ticket from stdin.
    case desktop

    /// What goes right behind `--json`.
    var options: [String] {
        switch self {
        case .plain: []
        case .review: [RelicCLIClient.reviewOption]
        case .desktop: [RelicCLIClient.desktopOption, "--stdin"]
        }
    }
}

/// Commands that need a person. The app shows what `--review` prints, asks for Touch ID or the login
/// password, and then runs the command with a ticket for exactly that action.
extension RelicCLIClient {
    static let jsonOption = "--json"
    static let reviewOption = "--review"
    static let desktopOption = "--desktop"

    /// What the person is asked to agree to. Changes nothing. `arguments` have `--json --review`, in this
    /// order, because the CLI names the first option that it doesn't know.
    /// Nil when the CLI has no review for this command and runs it with `--json` alone. Throws
    /// `.unsupportedCLI` when it doesn't know `--json` either.
    /// `formCodes` and `naming` are the ones of the command's run, so that both refuse with the same error.
    func review(_ arguments: [String], timeout: TimeInterval, formCodes: Set<String> = [],
                naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> ConsentAction? {
        guard let result = try await executeConfirmable(arguments, option: Self.reviewOption, timeout: timeout,
                                                        outputLimit: ConsentProtocol.maxMessageBytes)
        else { return nil }
        guard result.status == 0 else { throw Self.failure(of: result, formCodes: formCodes, naming: naming) }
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
    /// `secrets` go beside the ticket in the same document, for a command that needs a typed value too.
    func consented(_ arguments: [String], for action: ConsentAction, with secrets: [String: SecretValue] = [:],
                   timeout: TimeInterval,
                   outputLimit: Int, changes: Bool = true, formCodes: Set<String> = [],
                   naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> CommandResult {
        guard let tickets else { throw VaultError.confirmationFailed }
        let round = tickets.round
        let issued = IssuedTicket()
        defer { if let digest = issued.digest { tickets.remove(ticketDigest: digest) } }

        let run = { () async throws -> CommandResult in
            let result = try await executeConfirmable(arguments, option: Self.desktopOption, timeout: timeout,
                                                      outputLimit: outputLimit) { processID in
                guard let ticket = tickets.issue(for: action, processID: processID, validFor: timeout, in: round)
                else { return nil }
                guard let input = Self.consentInput(ticket: ticket, with: secrets) else {
                    tickets.remove(ticketDigest: ConsentCrypto.digest(ticket))
                    return nil
                }
                issued.digest = ConsentCrypto.digest(ticket)
                return input
            }
            guard let result else { throw VaultError.unsupportedCLI }
            return result
        }
        var result = changes ? try await started(run) : try await run()
        let typed = result.status == 0 ? [] : secrets.values.map { $0.reveal() }
        do {
            if changes {
                try requireChange(result, redacting: typed, formCodes: formCodes, naming: naming)
            } else if result.status != 0 {
                throw Self.failure(of: result, redacting: typed, formCodes: formCodes, naming: naming)
            }
        } catch {
            // The output can hold a value also when the command failed.
            result.stdout.resetBytes(in: 0..<result.stdout.count)
            // The app locked before the ticket was made. The CLI then complains about its input.
            if issued.digest == nil {
                switch error {
                case VaultError.commandFailed, VaultError.invalidInput: throw VaultError.confirmationFailed
                default: break
                }
            }
            throw error
        }
        return result
    }

    private static func consentInput(ticket: String, with secrets: [String: SecretValue]) -> Data? {
        guard !secrets.isEmpty else { return Data(#"{"ticket":"\#(ticket)"}"#.utf8) }
        var document = secrets.mapValues { $0.reveal() }
        document["ticket"] = ticket
        return try? JSONEncoder().encode(document)
    }

    /// Runs a command that changes something, and checks that it did. With an action the person confirmed
    /// it, and `arguments` have `--desktop --stdin`. Without one this is a CLI that asks for no consent.
    func change(_ arguments: [String], for action: ConsentAction?, requests: Int, formCodes: Set<String>,
                naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> CommandResult {
        let timeout = limits.timeout(requests: requests)
        if let action {
            return try await consented(arguments, for: action, timeout: timeout, outputLimit: limits.changeOutputLimit,
                                       formCodes: formCodes, naming: naming)
        }
        let result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: timeout, outputLimit: limits.changeOutputLimit)
        }
        try requireChange(result, formCodes: formCodes, naming: naming)
        return result
    }

    /// Nil when the CLI refused `option`. Throws `.unsupportedCLI` when it refused `--json`. Remembers for
    /// each command whether this file refused its option: `--review` of one command says nothing about
    /// another one.
    private func executeConfirmable(_ arguments: [String], option: String, timeout: TimeInterval, outputLimit: Int,
                                    lateInput: (@Sendable (Int32) -> Data?)? = nil) async throws -> CommandResult? {
        let command = arguments.prefix { !$0.hasPrefix("-") }.joined(separator: " ")
        let remembered = "\(command) \(option)", json = "\(remembered) \(Self.jsonOption)"
        guard support.mayAccept(json, trusted) else { throw VaultError.unsupportedCLI }
        guard support.mayAccept(remembered, trusted) else { return nil }
        let result = try await execute(arguments: arguments, input: nil, timeout: timeout, outputLimit: outputLimit,
                                       lateInput: lateInput)
        if Self.rejectsOption(Self.jsonOption, result) {
            // No CLI has the other option without this one.
            support.reject(json, trusted)
            support.reject(remembered, trusted)
            throw VaultError.unsupportedCLI
        }
        if Self.rejectsOption(option, result) {
            support.reject(remembered, trusted)
            return nil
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

// MARK: The two commands that always need it

extension RelicCLIClient {
    public func reviewAccess(_ id: String, for duration: AccessDuration?) async throws -> ConsentAction.AccessApprove {
        let action = try await review(ProjectArguments.reviewAccess(id, duration: duration),
                                      timeout: limits.timeout(requests: 6))
        guard let action else { throw VaultError.unsupportedCLI }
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

// MARK: The reviews of the commands that need it on a newer CLI only

/// Nil when this CLI has no review for the command. What a review says must be what was asked for, or it
/// throws `.invalidOutput`.
extension RelicCLIClient {
    public func reviewCollaborator(_ email: String, role: CollaboratorRole?,
                                   inProject id: String) async throws -> ConsentAction.MemberAdd? {
        let arguments = try ProjectArguments.addCollaborator(email, role: role, projectID: id, priceConfirmed: false,
                                                             mode: .review)
        let sent = try ProjectArguments.email(email)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 6), formCodes: Self.memberFormCodes)
        else { return nil }
        // The CLI looks the address up as it was typed, and in lowercase when that finds nobody. The action
        // has the form that found the account.
        guard case .memberAdd(let member) = action, Self.isSameText(member.projectId, id),
              Self.isSameText(member.email, sent) || Self.isSameText(member.email, sent.lowercased()),
              member.role.rawValue == (role ?? .viewer).rawValue
        else { throw VaultError.invalidOutput }
        return member
    }

    public func reviewUnprotection(of environment: EnvironmentAddress,
                                   id: String) async throws -> ConsentAction.AccessUnprotect? {
        let arguments = try ProjectArguments.setProtection(false, of: environment, mode: .review)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 2)) else { return nil }
        guard case .accessUnprotect(let removal) = action, Self.isSameText(removal.projectId, environment.projectID),
              Self.isSameText(removal.environmentId, id), Self.isSameText(removal.environment, environment.environment)
        else { throw VaultError.invalidOutput }
        return removal
    }

    public func reviewGiveAccess(to email: String, inProject id: String,
                                 ofOrganization organizationID: String) async throws -> ConsentAction.OrgApprove? {
        let arguments = try ProjectArguments.giveAccess(to: email, projectID: id, organizationID: organizationID,
                                                        mode: .review)
        let sent = try ProjectArguments.email(email)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 4), naming: Self.waitingRefusal)
        else { return nil }
        // The row has the address as the account has it, and so has the review. Letters that only become equal in
        // lowercase, such as "K" and the Kelvin sign, are another account. With a second project or member the
        // ticket would be for more than the row that was clicked.
        guard case .orgApprove(let approval) = action, Self.isSameText(approval.organizationId, organizationID),
              approval.projects.count == 1, let project = approval.projects.first, Self.isSameText(project.projectId, id),
              project.members.count == 1, let member = project.members.first,
              Self.isSameText(member.email, sent)
        else { throw VaultError.invalidOutput }
        return approval
    }

    public func reviewOverride(of secret: SecretAddress, environmentID: String, folderID: String?, allKeys: Bool,
                               for duration: AccessDuration, reason: String) async throws -> ConsentAction.AccessOverride? {
        let arguments = try ProjectArguments.overrideProtection(of: secret, allKeys: allKeys, duration: duration,
                                                                reason: reason, mode: .review)
        let sentReason = try ProjectArguments.reason(reason)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 2), formCodes: Self.formCodes)
        else { return nil }
        // The CLI finds the folder itself and prints its stored name, which is the one that was sent.
        guard case .accessOverride(let override) = action, Self.isSameText(override.projectId, secret.projectID),
              Self.isSameText(override.environmentId, environmentID),
              Self.isSameText(override.environment, secret.environment),
              Self.isSameText(override.folderId, folderID), Self.isSameText(override.folder, secret.folder),
              override.allKeys == allKeys, override.keys.count == (allKeys ? 0 : 1),
              allKeys || Self.isSameText(override.keys.first, secret.key),
              override.durationMs == duration.milliseconds, Self.isSameText(override.reason, sentReason)
        else { throw VaultError.invalidOutput }
        return override
    }

    public func reviewLink(_ link: NewVaultLink, of id: String) async throws -> ConsentAction.VaultLink? {
        let arguments = try VaultArguments.link(link, of: id, mode: .review)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 8), formCodes: Self.formCodes,
                                            naming: { Self.replacement($0, by: link) })
        else { return nil }
        guard case .vaultLink(let made) = action, Self.isSameText(made.itemId, id),
              Self.isSameText(made.field, link.field), Self.isSameText(made.variable, link.variable),
              Self.isSameText(made.projectId, link.projectID),
              Self.isSameText(made.environment.lowercased(), link.environment.lowercased()), made.profile == nil,
              Self.isSameText(made.folder, link.folder), made.override == link.replacesExisting
        else { throw VaultError.invalidOutput }
        return made
    }

    /// By bytes. Swift's `==` calls two spellings of "é" equal, and they are two names.
    static func isSameText(_ left: String?, _ right: String?) -> Bool {
        left.map { Array($0.utf8) } == right.map { Array($0.utf8) }
    }
}
