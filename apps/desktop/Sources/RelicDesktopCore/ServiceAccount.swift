import Foundation

/// Which pipelines can use a service account's token, together with their own OIDC token.
public enum ServiceAccountTrust: Equatable, Sendable {
    /// A nil branch stands for all of them.
    case gitHub(repository: String, branch: String?)
    case gitLab(project: String, branch: String?)
    case other(issuer: String, subject: String)

    static let gitHubIssuer = "https://token.actions.githubusercontent.com"
    static let gitLabIssuer = "https://gitlab.com"

    /// Reads the patterns that the CLI writes for `--github` and `--gitlab`. Any other one is shown as it is.
    init(issuer: String, subject: String) {
        if issuer == Self.gitHubIssuer, let match = subject.wholeMatch(of: #/repo:([^:*]+):(?:\*|ref:refs/heads/(.+))/#) {
            self = .gitHub(repository: CLIDocument.label(String(match.1)), branch: match.2.map { CLIDocument.label(String($0)) })
        } else if issuer == Self.gitLabIssuer,
                  let match = subject.wholeMatch(of: #/project_path:([^:*]+):(?:\*|ref_type:branch:ref:(.+))/#) {
            self = .gitLab(project: CLIDocument.label(String(match.1)), branch: match.2.map { CLIDocument.label(String($0)) })
        } else {
            self = .other(issuer: CLIDocument.label(issuer), subject: CLIDocument.label(subject))
        }
    }
}

/// An account whose token lets a machine read a project. Never carries the token.
public struct ServiceAccount: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let tokenPrefix: String
    public let trust: ServiceAccountTrust?
    /// Nil for one that doesn't expire.
    public let expiresAt: Date?
    public let lastUsedAt: Date?

    public init(id: String, name: String, tokenPrefix: String, trust: ServiceAccountTrust? = nil,
                expiresAt: Date? = nil, lastUsedAt: Date? = nil) {
        self.id = id
        self.name = name
        self.tokenPrefix = tokenPrefix
        self.trust = trust
        self.expiresAt = expiresAt
        self.lastUsedAt = lastUsedAt
    }
}

public struct ServiceAccountList: Equatable, Sendable {
    /// By name, without the revoked ones.
    public var accounts: [ServiceAccount]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(accounts: [ServiceAccount], omitted: Int = 0) {
        self.accounts = accounts
        self.omitted = omitted
    }
}

public struct NewServiceAccount: Equatable, Sendable {
    public enum Origin: Equatable, Sendable {
        case anywhere
        /// A nil branch stands for all of them.
        case gitHub(repository: String, branch: String?)
        case gitLab(project: String, branch: String?)
    }

    public var name: String
    /// Nil for never.
    public var expiresInDays: Int?
    public var origin: Origin

    public init(name: String, expiresInDays: Int?, origin: Origin = .anywhere) {
        self.name = name
        self.expiresInDays = expiresInDays
        self.origin = origin
    }

    /// Returns a trimmed copy, or throws `.invalidInput`.
    public func validated() throws(VaultError) -> NewServiceAccount {
        if let expiresInDays, !(1...365).contains(expiresInDays) {
            throw .invalidInput("Choose between 1 and 365 days.")
        }
        var copy = self
        copy.name = try ProjectArguments.newName(name)
        switch origin {
        case .anywhere:
            break
        case .gitHub(let repository, let branch):
            let path = repository.trimmingCharacters(in: .whitespacesAndNewlines)
            guard Self.isPath(path, parts: 2...2) else { throw .invalidInput("Enter the repository as owner/name.") }
            copy.origin = .gitHub(repository: path, branch: try Self.branch(branch))
        case .gitLab(let project, let branch):
            let path = project.trimmingCharacters(in: .whitespacesAndNewlines)
            guard Self.isPath(path, parts: 2...21) else {
                throw .invalidInput("Enter the project’s path, such as group/project.")
            }
            copy.origin = .gitLab(project: path, branch: try Self.branch(branch))
        }
        return copy
    }

    /// The CLI's rule. GitLab's groups can be nested.
    private static func isPath(_ path: String, parts: ClosedRange<Int>) -> Bool {
        let segments = path.split(separator: "/", omittingEmptySubsequences: false)
        return parts.contains(segments.count) && path.utf8.count <= ListedName.maxBytes
            && segments.allSatisfy { $0.wholeMatch(of: #/[A-Za-z0-9_.\-]+/#) != nil }
    }

    private static func branch(_ name: String?) throws(VaultError) -> String? {
        guard let name, name.contains(where: { !$0.isWhitespace }) else { return nil }
        return try ProjectArguments.newName(name)
    }
}

/// The only time that a token exists outside of the place where the person stores it.
public struct CreatedServiceAccount: Sendable {
    public let id: String
    public let name: String
    public let token: SecretValue

    public init(id: String, name: String, token: SecretValue) {
        self.id = id
        self.name = name
        self.token = token
    }
}

/// Decodes `relic service-account list --json` and the answer of `service-account create`.
enum ServiceAccountDecoder {
    static let maxAccounts = 4_096

    private struct Raw: Decodable {
        let id: String
        let name: String
        let tokenPrefix: String
        let expiresAt: String?
        let revokedAt: String?
        let lastUsedAt: String?
        let oidcIssuer: String?
        let oidcSubjectPattern: String?

        private enum CodingKeys: String, CodingKey {
            case id, name, tokenPrefix, expiresAt, revokedAt, lastUsedAt, oidcIssuer, oidcSubjectPattern
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            tokenPrefix = try container.decode(String.self, forKey: .tokenPrefix)
            // The CLI prints null. A missing key would read as "never expires" and "not revoked".
            expiresAt = try container.decode(String?.self, forKey: .expiresAt)
            revokedAt = try container.decode(String?.self, forKey: .revokedAt)
            lastUsedAt = try container.decode(String?.self, forKey: .lastUsedAt)
            oidcIssuer = try container.decode(String?.self, forKey: .oidcIssuer)
            oidcSubjectPattern = try container.decode(String?.self, forKey: .oidcSubjectPattern)
        }
    }

    private struct RawCreated: Decodable {
        let id: String
        let name: String
        let token: String
    }

    static func decode(_ data: Data, maxBytes: Int) throws(VaultListDecodingError) -> ServiceAccountList {
        let rows = try CLIDocument.decode([CLIDocument.Row<Raw>].self, from: data, maxBytes: maxBytes)
        guard rows.count <= maxAccounts else { throw .tooManyItems }
        var omitted = 0
        var seen = Set<String>()
        var accounts: [(name: ListedName, account: ServiceAccount)] = []
        for row in rows {
            guard let raw = row.value, VaultListDecoder.isReference(raw.id), let account = try? account(raw) else {
                omitted += 1
                continue
            }
            guard seen.insert(raw.id).inserted, raw.revokedAt == nil else { continue }
            accounts.append((ListedName(raw.name), account))
        }
        try CLIDocument.requireReadableRows(seen.count, of: rows.count)
        accounts.sort { left, right in
            left.name == right.name ? left.account.id < right.account.id : ListedName.isBefore(left.name, right.name)
        }
        return ServiceAccountList(accounts: accounts.map(\.account), omitted: omitted)
    }

    private static func account(_ raw: Raw) throws(VaultListDecodingError) -> ServiceAccount {
        var expiresAt: Date?, lastUsedAt: Date?
        if let text = raw.expiresAt { expiresAt = try CLIDocument.date(text) }
        if let text = raw.lastUsedAt { lastUsedAt = try CLIDocument.date(text) }
        return ServiceAccount(
            id: raw.id, name: ListedName(raw.name).display, tokenPrefix: CLIDocument.label(raw.tokenPrefix),
            trust: raw.oidcIssuer.map { ServiceAccountTrust(issuer: $0, subject: raw.oidcSubjectPattern ?? "") },
            expiresAt: expiresAt, lastUsedAt: lastUsedAt)
    }

    static func decodeCreated(_ data: Data, named name: String,
                              maxBytes: Int) throws(VaultListDecodingError) -> CreatedServiceAccount {
        let raw = try CLIDocument.decode(RawCreated.self, from: data, maxBytes: maxBytes)
        guard VaultListDecoder.isReference(raw.id) else { throw .invalidField("id") }
        guard raw.name == name else { throw .invalidField("name") }
        guard !raw.token.isEmpty else { throw .invalidField("token") }
        return CreatedServiceAccount(id: raw.id, name: ListedName(raw.name).display, token: SecretValue(raw.token))
    }
}
