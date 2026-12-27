import Foundation

/// A credential to create through `relic vault add --stdin`. Values only ever travel
/// to the CLI over stdin; they are never placed in arguments, logs or files.
/// The limits are those of `apps/cli/lib/vault-model.ts`.
public enum NewCredential: Sendable, Equatable {
    case api(name: String, value: String, expiresAt: Date? = nil)
    case secret(name: String, value: String, expiresAt: Date? = nil)
    case login(name: String, username: String, password: String, url: String?, expiresAt: Date? = nil)

    /// In UTF-16 units.
    public static let maxNameLength = 128
    /// Of every field, in UTF-8.
    public static let maxValueBytes = 8 * 1024
    public static let maxURLLength = 2048
    public static let maxPayloadBytes = 256 * 1024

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
            return .api(name: name, value: try Self.validField(value, label: "Value"), expiresAt: date)
        case .secret(_, let value, let date):
            return .secret(name: name, value: try Self.validField(value, label: "Value"), expiresAt: date)
        case .login(_, let username, let password, let url, let date):
            return .login(
                name: name,
                username: try Self.validUsername(username),
                password: try Self.validField(password, label: "Password"),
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

    // `VaultItemChange` follows the same rules.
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

    static func validUsername(_ username: String) throws(VaultError) -> String {
        let trimmed = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw .invalidInput("Enter a username.") }
        guard !hasControl(trimmed) else {
            throw .invalidInput("Usernames can't contain line breaks or control characters.")
        }
        return try validField(trimmed, label: "Username")
    }

    static func validField(_ value: String, label: String) throws(VaultError) -> String {
        guard !value.isEmpty else { throw .invalidInput("Enter a \(label.lowercased()).") }
        guard value.utf8.count <= maxValueBytes else {
            throw .invalidInput("\(label)s can be at most \(maxValueBytes / 1024) KB. Use `relic vault add --stdin` in Terminal to save longer text as a note.")
        }
        // Scalars and not characters, because Swift reads "\r\n" as one character.
        guard !value.unicodeScalars.contains(where: { $0 == "\n" || $0 == "\r" }) else {
            throw .invalidInput("\(label)s must be one line. Remove the line breaks, also at the end, or use `relic vault add --stdin` in Terminal to save the text as a note.")
        }
        guard !value.unicodeScalars.contains("\0") else {
            throw .invalidInput("\(label)s can't contain NUL characters.")
        }
        return value
    }

    static func validURL(_ url: String?) throws(VaultError) -> String? {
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
