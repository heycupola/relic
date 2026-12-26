import Foundation

/// Changes of one vault item. The CLI checks the item on the server, so a wrong ID changes nothing.
extension RelicCLIClient {
    public func update(_ change: VaultItemChange, of id: String, ifRevision revision: Int) async throws {
        let arguments = try VaultArguments.update(id, ifRevision: revision)
        var payload = try change.stdinPayload()
        defer { payload.resetBytes(in: 0..<payload.count) }
        let report = try await report(redacting: change.secretValues, formCodes: Self.formCodes, naming: { error in
            // The CLI has no code of its own for this yet, only the sentence.
            error.code == "item_changed"
                || (error.code == "failed" && error.message == "Item changed elsewhere. Reload your vault and try again.")
                ? .itemChanged : nil
        }) {
            try await execute(arguments: arguments, input: payload, timeout: limits.timeout(requests: 4),
                              outputLimit: limits.changeOutputLimit)
        }
        guard report.id == id else { throw VaultError.outcomeUnknown }
    }

    public func delete(_ id: String) async throws {
        let report = try await changeItem(VaultArguments.delete(id), requests: 3)
        guard report.id == id, report.deleted == true else { throw VaultError.outcomeUnknown }
    }

    public func setExpiry(_ date: Date?, of id: String) async throws {
        /// The key has to be there: null means that the date is gone.
        struct Answer: Decodable {
            let id: String
            let expiresAt: String?

            private enum CodingKeys: String, CodingKey { case id, expiresAt }

            init(from decoder: any Decoder) throws {
                let container = try decoder.container(keyedBy: CodingKeys.self)
                id = try container.decode(String.self, forKey: .id)
                expiresAt = try container.decode(String?.self, forKey: .expiresAt)
            }
        }
        let date = date.map { Date(timeIntervalSince1970: $0.timeIntervalSince1970.rounded(.down)) }
        if let date, !(Date().timeIntervalSince1970..<253_402_300_800).contains(date.timeIntervalSince1970) {
            throw VaultError.invalidInput("Choose a future expiration date.")
        }
        let arguments = try VaultArguments.expiry(date, of: id)
        let result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 4),
                              outputLimit: limits.changeOutputLimit)
        }
        try requireChange(result, formCodes: Self.formCodes)
        guard let answer = try? CLIDocument.decode(Answer.self, from: result.stdout, maxBytes: limits.changeOutputLimit),
              let confirmed = try? answer.expiresAt.map({ try CLIDocument.date($0) }) ?? .distantPast,
              answer.id == id, confirmed == date ?? .distantPast
        else { throw VaultError.outcomeUnknown }
    }

    public func link(_ link: NewVaultLink, of id: String, reviewed action: ConsentAction.VaultLink? = nil) async throws {
        let arguments = try VaultArguments.link(link, of: id, mode: action == nil ? .plain : .desktop)
        let report = try changeReport(try await change(
            arguments, for: action.map(ConsentAction.vaultLink), requests: 8, formCodes: Self.formCodes,
            naming: { Self.replacement($0, by: link) }))
        guard report.id == id, let made = report.link, made.variable == link.variable, made.field == link.field,
              made.projectId == link.projectID
        else { throw VaultError.outcomeUnknown }
    }

    /// The refusal of a link whose variable exists in its place.
    static func replacement(_ error: ErrorBody, by link: NewVaultLink) -> VaultError? {
        guard error.code == "invalid_option", !link.replacesExisting else { return nil }
        // A newer CLI is asked to say it with `confirmation`. Until then only the sentence's end tells.
        let isTaken = error.confirmation == "override"
            || error.message.hasSuffix(" Pass --override to replace it with the personal value.")
        return isTaken ? .linkWouldReplace(variable: link.variable, place: link.place) : nil
    }

    public func unlink(_ link: VaultLink, of id: String) async throws {
        let report = try await changeItem(VaultArguments.unlink(link, of: id), requests: 4)
        guard report.id == id, let removed = report.removed, removed.count == 1, removed[0].variable == link.variable
        else { throw VaultError.outcomeUnknown }
    }

    private func changeItem(_ arguments: [String], requests: Int) async throws -> ChangeReport {
        try await report {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: requests),
                              outputLimit: limits.changeOutputLimit)
        }
    }
}
