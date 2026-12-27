import Foundation

/// A read-only copy of one environment's values, for one other account. Names, counts and an email only.
public struct EnvironmentShare: Identifiable, Equatable, Sendable {
    public let id: String
    /// Counts how often the owner published it.
    public let revision: Int
    public let keyCount: Int
    /// Nil when it is deleted. The CLI gives no ID, and two projects can have one name. So this is only shown.
    public let project: String?
    /// Nil when it is deleted.
    public let environment: String?
    /// The recipient of a sent share, and the owner of a received one. Nil without a verified email.
    public let otherParty: String?
    /// When the owner published these values.
    public let updatedAt: Date

    public init(id: String, revision: Int, keyCount: Int, project: String?, environment: String?, otherParty: String?,
                updatedAt: Date) {
        self.id = id
        self.revision = revision
        self.keyCount = keyCount
        self.project = project
        self.environment = environment
        self.otherParty = otherParty
        self.updatedAt = updatedAt
    }
}

/// The shares of the account, the newest first, as the CLI prints them.
public struct EnvironmentShareList: Equatable, Sendable {
    /// The fingerprint of the person's own public key, which an owner compares before a share.
    public var ownKey: String
    public var received: [EnvironmentShare]
    public var sent: [EnvironmentShare]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(ownKey: String, received: [EnvironmentShare] = [], sent: [EnvironmentShare] = [], omitted: Int = 0) {
        self.ownKey = ownKey
        self.received = received
        self.sent = sent
        self.omitted = omitted
    }
}

/// Decodes `relic env shares --json`.
enum EnvironmentShareDecoder {
    /// In each direction. The CLI loads every page.
    static let maxShares = 500

    private struct Raw: Decodable {
        let fingerprint: String
        let received: [CLIDocument.Row<RawShare>]
        let sent: [CLIDocument.Row<RawShare>]
    }

    private struct RawShare: Decodable {
        let id: String
        let revision: Int
        let keyCount: Int
        let project: String?
        let environment: String?
        let otherParty: String?
        /// Milliseconds since 1970, where most commands print ISO text.
        let updatedAt: Double
    }

    static func decode(_ data: Data, maxBytes: Int) throws(VaultListDecodingError) -> EnvironmentShareList {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.fingerprint.utf8.count == 64, raw.fingerprint.allSatisfy({ $0.isASCII && $0.isHexDigit })
        else { throw .invalidField("fingerprint") }
        guard raw.received.count <= maxShares, raw.sent.count <= maxShares else { throw .tooManyItems }
        let received = shares(raw.received), sent = shares(raw.sent)
        let total = raw.received.count + raw.sent.count
        try CLIDocument.requireReadableRows(total - received.omitted - sent.omitted, of: total)
        return EnvironmentShareList(ownKey: raw.fingerprint, received: received.shares, sent: sent.shares,
                                    omitted: received.omitted + sent.omitted)
    }

    private static func shares(_ rows: [CLIDocument.Row<RawShare>]) -> (shares: [EnvironmentShare], omitted: Int) {
        var omitted = 0
        var seen = Set<String>()
        var shares: [EnvironmentShare] = []
        for row in rows {
            guard let raw = row.value, VaultListDecoder.isReference(raw.id), raw.revision > 0, raw.keyCount >= 0,
                  raw.updatedAt > 0, raw.updatedAt < 1e15
            else {
                omitted += 1
                continue
            }
            guard seen.insert(raw.id).inserted else { continue }
            shares.append(EnvironmentShare(
                id: raw.id, revision: raw.revision, keyCount: raw.keyCount,
                project: raw.project.flatMap(CLIDocument.visibleLabel),
                environment: raw.environment.flatMap(CLIDocument.visibleLabel),
                otherParty: raw.otherParty.flatMap(CLIDocument.visibleLabel),
                updatedAt: Date(timeIntervalSince1970: raw.updatedAt / 1000)))
        }
        return (shares, omitted)
    }
}

// MARK: Commands

/// The commands of environment shares. Making or refreshing one needs a review and a ticket: a CLI without
/// them can't do it from here.
extension RelicCLIClient {
    public func environmentShares() async throws -> EnvironmentShareList {
        let maxBytes = limits.peopleOutputLimit
        // One request for the account, and the pages of the longer list.
        let result = try await execute(arguments: ProjectArguments.environmentShares, input: nil,
                                       timeout: limits.timeout(requests: 4), outputLimit: maxBytes)
        guard result.status == 0 else { throw Self.failure(of: result) }
        guard let list = try? EnvironmentShareDecoder.decode(result.stdout, maxBytes: maxBytes)
        else { throw VaultError.invalidOutput }
        return list
    }

    public func reviewEnvironmentShare(of environment: EnvironmentAddress, id: String,
                                       with email: String) async throws -> ConsentAction.EnvironmentShare {
        let arguments = try ProjectArguments.shareEnvironment(environment, with: email, mode: .review)
        let sent = try ProjectArguments.email(email)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 2), naming: Self.shareRefusal)
        else { throw VaultError.unsupportedCLI }
        // The command takes the environment's name. Its ID in the review is what says that it is the one that
        // was clicked. The CLI looks the address up in lowercase.
        guard case .environmentShare(let share) = action, share.shareId == nil,
              Self.isSameText(share.projectId, environment.projectID), Self.isSameText(share.environmentId, id),
              Self.isSameText(share.environment, environment.environment),
              Self.isSameText(share.recipientEmail, sent) || Self.isSameText(share.recipientEmail, sent.lowercased())
        else { throw VaultError.invalidOutput }
        return share
    }

    public func reviewShareRefresh(_ id: String) async throws -> ConsentAction.EnvironmentShare {
        let action = try await review(ProjectArguments.refreshShare(id, mode: .review),
                                      timeout: limits.timeout(requests: 2), naming: Self.shareRefusal)
        guard let action else { throw VaultError.unsupportedCLI }
        guard case .environmentRefresh(let share) = action, Self.isSameText(share.shareId, id)
        else { throw VaultError.invalidOutput }
        return share
    }

    public func shareEnvironment(with email: String, reviewed: ConsentAction.EnvironmentShare) async throws {
        let environment = EnvironmentAddress(projectID: reviewed.projectId, environment: reviewed.environment)
        try await publish(ProjectArguments.shareEnvironment(environment, with: email, mode: .desktop),
                          for: .environmentShare(reviewed), reviewed)
    }

    public func refreshShare(reviewed: ConsentAction.EnvironmentShare) async throws {
        guard let id = reviewed.shareId else { throw VaultError.reviewChanged }
        try await publish(ProjectArguments.refreshShare(id, mode: .desktop), for: .environmentRefresh(reviewed), reviewed)
    }

    private func publish(_ arguments: [String], for action: ConsentAction,
                         _ share: ConsentAction.EnvironmentShare) async throws {
        struct Answer: Decodable {
            let id: String
            let revision: Int
            let projectId: String
            let recipientFingerprint: String
        }
        // Three requests. The fourth one's time is for the app's answer and for encrypting the values.
        let result = try await consented(arguments, for: action, timeout: limits.timeout(requests: 4),
                                         outputLimit: limits.changeOutputLimit, naming: Self.shareRefusal)
        guard let answer = try? CLIDocument.decode(Answer.self, from: result.stdout, maxBytes: limits.changeOutputLimit),
              VaultListDecoder.isReference(answer.id), share.shareId == nil || Self.isSameText(answer.id, share.shareId),
              Self.isSameText(answer.projectId, share.projectId), answer.revision == share.revision,
              Self.isSameText(answer.recipientFingerprint, share.recipientFingerprint)
        else { throw VaultError.outcomeUnknown }
    }

    public func revokeShare(_ id: String) async throws {
        let arguments = try ProjectArguments.revokeShare(id)
        let report = try await report(naming: Self.shareRefusal) {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 1),
                              outputLimit: limits.changeOutputLimit)
        }
        guard Self.isSameText(report.id, id), report.revoked == true else { throw VaultError.outcomeUnknown }
    }

    static let alreadySharedSentence = "Already shared with them. To send the current values, choose Refresh… under "
        + "Environment Shares… in the account menu."

    /// Most refusals of these commands have one code, so only the sentence tells them apart. Every other one is
    /// shown as the CLI wrote it.
    static func shareRefusal(_ error: ErrorBody) -> VaultError? {
        if error.code == "environment_not_found" { return .notFound(.environment, detail: nil) }
        guard error.code == "failed" else { return nil }
        switch error.message {
        case "Environment not found": return .notFound(.environment, detail: nil)
        case "Project share not found": return .notFound(.environmentShare, detail: nil)
        case "Already shared. Refresh the existing publication instead.": return .invalidInput(alreadySharedSentence)
        default: break
        }
        let aboutTheAddress = ["No account that you can share with has this email.",
                               // From a server without the allowed emails.
                               "A verified recipient with encryption keys is required.",
                               "This person already has project-wide access.",
                               "Choose another verified account with encryption keys."]
        guard aboutTheAddress.contains(where: error.message.hasPrefix),
              let sentence = OutputSanitizer.summary(Data(error.message.utf8))
        else { return nil }
        return .invalidInput(sentence)
    }
}
