import Foundation

/// A credential to create through `relic vault add --stdin`. Values only ever travel
/// to the CLI over stdin; they are never placed in arguments, logs or files.
/// The limits are those of `apps/cli/lib/vault-model.ts`.
public struct NewCredential: Sendable, Equatable {
    public let kind: CredentialKind
    public let name: String
    /// By field name, without `expires_at`.
    public let fields: [String: String]
    public let expiresAt: Date?

    /// In UTF-16 units.
    public static let maxNameLength = 128
    public static let maxURLLength = 2048
    public static let maxPayloadBytes = 256 * 1024

    public init(kind: CredentialKind, name: String, fields: [String: String], expiresAt: Date? = nil) {
        self.kind = kind
        self.name = name
        self.fields = fields
        self.expiresAt = expiresAt
    }

    public static func api(name: String, value: String, expiresAt: Date? = nil) -> NewCredential {
        NewCredential(kind: .api, name: name, fields: ["value": value], expiresAt: expiresAt)
    }

    public static func secret(name: String, value: String, expiresAt: Date? = nil) -> NewCredential {
        NewCredential(kind: .secret, name: name, fields: ["value": value], expiresAt: expiresAt)
    }

    public static func login(name: String, username: String, password: String, url: String?,
                             expiresAt: Date? = nil) -> NewCredential {
        var fields = ["username": username, "password": password]
        fields["url"] = url
        return NewCredential(kind: .login, name: name, fields: fields, expiresAt: expiresAt)
    }

    /// Strings that must never appear in anything shown back to the user.
    public var secretValues: [String] {
        kind.fields.filter(\.isSecret).compactMap { fields[$0.name] }
    }

    /// Returns a normalized copy (a trimmed name, and each field by the rules of its kind) or throws
    /// `.invalidInput`. Fields without text are left out.
    public func validated() throws(VaultError) -> NewCredential {
        let name = try Self.validName(name)
        guard fields.keys.allSatisfy({ kind.field($0) != nil }) else {
            throw .invalidInput("This field can’t be saved here.")
        }
        var valid: [String: String] = [:]
        for field in kind.fields {
            valid[field.name] = try kind.validated(fields[field.name] ?? "", for: field.name)
            guard valid[field.name] != nil || !field.isRequired else {
                throw .invalidInput("Enter \(field.noun).")
            }
        }
        if let sentence = kind.needsOneOfSentence, !kind.hasOneOfNeeded(in: Set(valid.keys)) {
            throw .invalidInput(sentence)
        }
        // The date is one of the CLI's fields, so it counts as well.
        try Self.requireRoom(for: Array(valid.values) + [expiresAtField].compactMap { $0 })
        if let date = expiresAt {
            guard kind.hasExpiry else { throw .invalidInput("Files and secure notes have no expiration.") }
            guard date.timeIntervalSince1970.isFinite, date > Date(),
                  date.timeIntervalSince1970 < 253_402_300_800 else {
                throw .invalidInput("Choose a future expiration date.")
            }
        }
        return NewCredential(kind: kind, name: name, fields: valid, expiresAt: expiresAt)
    }

    private var expiresAtField: String? {
        expiresAt?.ISO8601Format(.init(includingFractionalSeconds: true))
    }

    /// The exact JSON document written to the CLI's stdin.
    public func stdinPayload() throws(VaultError) -> Data {
        let credential = try validated()
        var fields = credential.fields
        fields["expires_at"] = credential.expiresAtField
        let document: [String: Any] = [
            "kind": credential.kind.rawValue,
            "name": credential.name,
            "fields": fields,
        ]
        // Escaped slashes would only make a certificate longer, and the document has a limit.
        let options: JSONSerialization.WritingOptions = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? JSONSerialization.data(withJSONObject: document, options: options) else {
            throw .invalidInput("The credential couldn't be encoded.")
        }
        guard data.count <= Self.maxPayloadBytes else {
            throw .invalidInput("The credential is too large.")
        }
        return data
    }

    // `VaultItemChange` and `CredentialKind` follow the same rules.
    static func validName(_ name: String) throws(VaultError) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw .invalidInput("Enter a name.") }
        guard trimmed.utf16.count <= maxNameLength else {
            throw .invalidInput("Names can be at most \(maxNameLength) characters.")
        }
        guard !hasControl(trimmed), !trimmed.unicodeScalars.contains(where: VaultListDecoder.isUnsafeScalar) else {
            throw .invalidInput("Names can't contain line breaks or control characters.")
        }
        return trimmed
    }

    static func validURL(_ trimmed: String) throws(VaultError) -> String {
        guard trimmed.count <= maxURLLength,
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = components.host, !host.isEmpty
        else {
            throw .invalidInput("Enter a full website address starting with https://, or leave it empty.")
        }
        return trimmed
    }

    static func requireRoom(for values: [String]) throws(VaultError) {
        guard values.reduce(0, { $0 + $1.utf8.count }) <= CredentialKind.maxItemBytes else {
            throw .invalidInput("The item is too large. Its fields can hold 128 KB together.")
        }
    }

    static func hasControl(_ string: String) -> Bool {
        string.unicodeScalars.contains { $0.properties.generalCategory == .control }
    }
}
