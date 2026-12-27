import Foundation

/// The kinds that `relic vault add` takes, in the CLI's order. The table below is the one of
/// `apps/cli/lib/vault-model.ts`, and a test compares the two.
public enum CredentialKind: String, CaseIterable, Sendable, Codable {
    case api
    case login
    case database
    case ssh
    case certificate
    case file
    case note
    case secret

    public var displayName: String {
        switch self {
        case .api: "API Key"
        case .login: "Login"
        case .database: "Database"
        case .ssh: "SSH Key"
        case .certificate: "Certificate"
        case .file: "File"
        case .note: "Secure Note"
        case .secret: "Secret"
        }
    }

    public var symbolName: String {
        switch self {
        case .api: "key.horizontal"
        case .login: "person.badge.key"
        case .database: "cylinder"
        case .ssh: "terminal"
        case .certificate: "checkmark.seal"
        case .file: "doc"
        case .note: "note.text"
        case .secret: "lock.doc"
        }
    }
}

/// One field of a kind.
public struct VaultField: Equatable, Sendable {
    public enum Format: Equatable, Sendable { case port }

    /// The CLI's name of the field.
    public let name: String
    /// As a form has it.
    public let label: String
    /// As a sentence has it, with its article.
    public let noun: String
    public let isRequired: Bool
    /// Hidden while it is typed, and never shown back in an error.
    public let isSecret: Bool
    public let isMultiline: Bool
    public let format: Format?

    /// In UTF-8.
    public var maxBytes: Int { isMultiline ? 64 * 1024 : 8 * 1024 }

    /// The noun without its article: "Show private key".
    public var bareNoun: String { String(noun.drop { $0 != " " }.dropFirst()) }

    /// At the start of a sentence.
    var capitalizedNoun: String { noun.prefix(1).uppercased() + noun.dropFirst() }

    fileprivate static func line(_ name: String, _ label: String, _ noun: String, required: Bool = false,
                                 secret: Bool = false, format: Format? = nil) -> VaultField {
        VaultField(name: name, label: label, noun: noun, isRequired: required, isSecret: secret,
                   isMultiline: false, format: format)
    }

    fileprivate static func text(_ name: String, _ label: String, _ noun: String, required: Bool = false,
                                 secret: Bool = false) -> VaultField {
        VaultField(name: name, label: label, noun: noun, isRequired: required, isSecret: secret,
                   isMultiline: true, format: nil)
    }
}

extension CredentialKind {
    /// Of all fields of one item together, in UTF-8.
    static let maxItemBytes = 128 * 1024

    /// In the CLI's order, without `expires_at`: a date has its own control and its own command.
    public var fields: [VaultField] {
        switch self {
        case .api:
            [.line("value", "API key", "an API key", required: true, secret: true),
             .line("key_id", "Key ID", "a key ID"),
             .line("url", "URL", "a URL")]
        case .login:
            [.line("username", "Username", "a username", required: true),
             .line("password", "Password", "a password", required: true, secret: true),
             .line("url", "Website", "a website")]
        case .database:
            [.line("url", "Connection URL", "a connection URL", secret: true),
             .line("host", "Host", "a host"),
             .line("port", "Port", "a port", format: .port),
             .line("database", "Database", "a database name"),
             .line("username", "Username", "a username"),
             .line("password", "Password", "a password", secret: true)]
        case .ssh:
            [.text("private_key", "Private key", "a private key", required: true, secret: true),
             .text("public_key", "Public key", "a public key"),
             .line("passphrase", "Passphrase", "a passphrase", secret: true),
             .line("host", "Host", "a host"),
             .line("username", "Username", "a username")]
        case .certificate:
            [.text("certificate", "Certificate", "a certificate", required: true),
             .text("private_key", "Private key", "a private key", secret: true),
             .text("chain", "Certificate chain", "a certificate chain"),
             .line("passphrase", "Passphrase", "a passphrase", secret: true)]
        case .file:
            [.line("filename", "File name", "a file name", required: true),
             .text("content", "Content", "the content", required: true, secret: true)]
        case .note:
            [.text("body", "Note", "a note", required: true, secret: true)]
        case .secret:
            [.line("value", "Value", "a value", required: true, secret: true)]
        }
    }

    public func field(_ name: String) -> VaultField? { fields.first { $0.name == name } }

    public var hasExpiry: Bool { self != .file && self != .note }

    /// At least one of these has to be there. Empty for a kind without such a rule.
    public var needsOneOf: [String] { self == .database ? ["url", "host"] : [] }

    /// The rule of `needsOneOf` as a sentence.
    public var needsOneOfSentence: String? {
        self == .database ? "A database needs a connection URL or a host." : nil
    }

    /// The field that an item of this kind is about.
    public var primaryField: String {
        switch self {
        case .api, .secret: "value"
        case .login: "password"
        case .database: "url"
        case .ssh: "private_key"
        case .certificate: "certificate"
        case .file: "content"
        case .note: "body"
        }
    }

    /// The field that "Generate" fills. The CLI generates no API key, and this app always has.
    public var generatedField: String? {
        switch self {
        case .login, .database: "password"
        case .api, .secret: "value"
        case .ssh, .certificate, .file, .note: nil
        }
    }

    /// Whether an item with these fields has all that the kind needs.
    public func isComplete(with names: Set<String>) -> Bool {
        fields.allSatisfy { !$0.isRequired || names.contains($0.name) } && hasOneOfNeeded(in: names)
    }

    func hasOneOfNeeded(in names: Set<String>) -> Bool {
        needsOneOf.isEmpty || needsOneOf.contains(where: names.contains)
    }

    /// The text as it is saved, or nil when there is none. New items and edits follow the same rules, which
    /// are the CLI's and a few of the app's own. What is trimmed is only what people read: a secret and a
    /// text of several lines go to the CLI as they are.
    public func validated(_ text: String, for name: String) throws(VaultError) -> String? {
        guard let field = field(name) else { throw .invalidInput("This field can’t be saved here.") }
        let isPlainLine = !field.isSecret && !field.isMultiline
        let text = isPlainLine ? text.trimmingCharacters(in: .whitespacesAndNewlines) : text
        guard !text.isEmpty else { return nil }
        guard text.utf8.count <= field.maxBytes else {
            throw .invalidInput("\(field.capitalizedNoun) can be at most \(field.maxBytes / 1024) KB.")
        }
        let scalars = text.unicodeScalars
        guard !scalars.contains("\0") else {
            throw .invalidInput("\(field.capitalizedNoun) can’t contain NUL characters.")
        }
        // Scalars and not characters, because Swift reads "\r\n" as one character.
        guard field.isMultiline || !scalars.contains(where: { $0 == "\n" || $0 == "\r" }) else {
            throw .invalidInput(
                "\(field.capitalizedNoun) must be one line. Remove the line breaks, also at the end.")
        }
        guard !isPlainLine || !NewCredential.hasControl(text) else {
            throw .invalidInput("\(field.capitalizedNoun) can’t contain control characters.")
        }
        if field.format == .port, !Self.isPort(text) {
            throw .invalidInput("A port is a number from 1 to 65535.")
        }
        // A database's URL is a connection string, which has other schemes.
        if name == "url", self == .api || self == .login { return try NewCredential.validURL(text) }
        return text
    }

    /// The CLI's `^\d{1,5}$`, which takes ASCII digits only.
    private static func isPort(_ text: String) -> Bool {
        guard (1...5).contains(text.utf8.count), text.utf8.allSatisfy({ (0x30...0x39).contains($0) }),
              let port = Int(text) else { return false }
        return (1...65_535).contains(port)
    }
}
