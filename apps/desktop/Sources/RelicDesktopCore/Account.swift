import Foundation

/// The signed-in person, as `relic whoami --json` reports them.
public struct Account: Equatable, Sendable {
    public let id: String
    public let email: String
    public let name: String?
    /// The CLI's word, such as "Pro", "Pro trial", "Team" or "No plan".
    public let plan: String
    public let canWrite: Bool
    /// False until a master password was set up. These two are nil when the CLI doesn't report them.
    public let hasKeys: Bool?
    /// Whether the CLI has a master password on this Mac. It can be a wrong one.
    public let hasStoredPassword: Bool?

    public init(id: String, email: String, name: String? = nil, plan: String, canWrite: Bool,
                hasKeys: Bool? = nil, hasStoredPassword: Bool? = nil) {
        self.id = id
        self.email = email
        self.name = name
        self.plan = plan
        self.canWrite = canWrite
        self.hasKeys = hasKeys
        self.hasStoredPassword = hasStoredPassword
    }
}

enum AccountDecoder {
    static let maxBytes = 64 * 1024

    private struct Raw: Decodable {
        let id: String
        let name: String?
        let email: String
        let plan: String
        let canWrite: Bool
        /// Read like rows, so that a wrong type costs only the key.
        let hasKeys: CLIDocument.Row<Bool>?
        let hasStoredPassword: CLIDocument.Row<Bool>?
    }

    static func decode(_ data: Data) throws(VaultListDecodingError) -> Account {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard VaultListDecoder.isReference(raw.id) else { throw .invalidField("id") }
        guard let email = CLIDocument.visibleLabel(raw.email) else { throw .invalidField("email") }
        guard let plan = CLIDocument.visibleLabel(raw.plan) else { throw .invalidField("plan") }
        return Account(id: raw.id, email: email, name: raw.name.flatMap(CLIDocument.visibleLabel), plan: plan,
                       canWrite: raw.canWrite, hasKeys: raw.hasKeys?.value,
                       hasStoredPassword: raw.hasStoredPassword?.value)
    }
}
