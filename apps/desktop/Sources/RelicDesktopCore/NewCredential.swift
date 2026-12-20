import Foundation

/// A credential to create through `relic vault add --stdin`. Values only ever travel
/// to the CLI over stdin; they are never placed in arguments, logs or files.
public enum NewCredential: Sendable, Equatable {
    case api(name: String, value: String, expiresAt: Date? = nil)
    case secret(name: String, value: String, expiresAt: Date? = nil)
    case login(name: String, username: String, password: String, url: String?, expiresAt: Date? = nil)

    public static let maxNameLength = 200
    public static let maxValueBytes = 32 * 1024
    public static let maxURLLength = 2048
    public static let maxPayloadBytes = 128 * 1024

    public var kind: CredentialKind {
        switch self {
        case .api: .api
        case .secret: .secret
        case .login: .login
        }
    }

    public var name: String {
        switch self {
        case .api(let name, _, _), .secret(let name, _, _), .login(let name, _, _, _, _): name
        }
    }

    public var expiresAt: Date? {
        switch self {
        case .api(_, _, let date), .secret(_, _, let date), .login(_, _, _, _, let date): date
        }
    }

    /// Strings that must never appear in anything shown back to the user.
    public var secretValues: [String] {
        switch self {
        case .api(_, let value, _), .secret(_, let value, _): [value]
        case .login(_, _, let password, _, _): [password]
        }
    }

    /// Returns a normalized copy (trimmed name/username/URL) or throws `.invalidInput`.
    public func validated() throws(VaultError) -> NewCredential {
        let name = try Self.validName(name)
        if let date = expiresAt {
            guard date.timeIntervalSince1970.isFinite, date > Date(), date.timeIntervalSince1970 < 253_402_300_800 else {
                throw .invalidInput("Choose a future expiration date.")
            }
        }
        switch self {
        case .api(_, let value, let date):
            return .api(name: name, value: try Self.validSecret(value, label: "Value"), expiresAt: date)
        case .secret(_, let value, let date):
            return .secret(name: name, value: try Self.validSecret(value, label: "Value"), expiresAt: date)
        case .login(_, let username, let password, let url, let date):
            let trimmedUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedUser.isEmpty else { throw .invalidInput("Enter a username.") }
            guard trimmedUser.utf8.count <= 1024, !Self.hasControl(trimmedUser) else {
                throw .invalidInput("The username is too long or contains control characters.")
            }
            return .login(
                name: name,
                username: trimmedUser,
                password: try Self.validSecret(password, label: "Password"),
                url: try Self.validURL(url),
                expiresAt: date
            )
        }
    }

    /// The exact JSON document written to the CLI's stdin.
    public func stdinPayload() throws(VaultError) -> Data {
        let credential = try validated()
        var fields: [String: String]
        switch credential {
        case .api(_, let value, _), .secret(_, let value, _):
            fields = ["value": value]
        case .login(_, let username, let password, let url, _):
            var login = ["username": username, "password": password]
            if let url { login["url"] = url }
            fields = login
        }
        if let date = credential.expiresAt {
            fields["expires_at"] = date.ISO8601Format(.init(includingFractionalSeconds: true))
        }
        let document: [String: Any] = [
            "kind": credential.kind.rawValue,
            "name": credential.name,
            "fields": fields,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: document, options: [.sortedKeys]) else {
            throw .invalidInput("The credential couldn't be encoded.")
        }
        guard data.count <= Self.maxPayloadBytes else {
            throw .invalidInput("The credential is too large.")
        }
        return data
    }

    private static func validName(_ name: String) throws(VaultError) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw .invalidInput("Enter a name.") }
        guard trimmed.count <= maxNameLength else {
            throw .invalidInput("Names can be at most \(maxNameLength) characters.")
        }
        guard !hasControl(trimmed), !trimmed.unicodeScalars.contains(where: VaultListDecoder.isUnsafeScalar) else {
            throw .invalidInput("Names can't contain line breaks or control characters.")
        }
        return trimmed
    }

    private static func validSecret(_ value: String, label: String) throws(VaultError) -> String {
        guard !value.isEmpty else { throw .invalidInput("Enter a \(label.lowercased()).") }
        guard value.utf8.count <= maxValueBytes else {
            throw .invalidInput("\(label) is larger than \(maxValueBytes / 1024) KB.")
        }
        guard !value.unicodeScalars.contains("\0") else {
            throw .invalidInput("\(label) can't contain NUL characters.")
        }
        return value
    }

    private static func validURL(_ url: String?) throws(VaultError) -> String? {
        guard let trimmed = url?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        guard trimmed.count <= maxURLLength, !hasControl(trimmed),
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = components.host, !host.isEmpty
        else {
            throw .invalidInput("Enter a full website address starting with https://, or leave it empty.")
        }
        return trimmed
    }

    private static func hasControl(_ string: String) -> Bool {
        string.unicodeScalars.contains { $0.properties.generalCategory == .control }
    }
}
