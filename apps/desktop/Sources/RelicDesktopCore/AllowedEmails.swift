import Foundation

/// An email whose account may find this one, to add it to a project or share an environment with it.
public struct AllowedEmail: Identifiable, Equatable, Sendable {
    /// As the server stores it, in lowercase. It is also what the commands take.
    public let email: String
    public let allowedAt: Date

    public var id: String { email }

    public init(email: String, allowedAt: Date) {
        self.email = email
        self.allowedAt = allowedAt
    }

    /// Whether the app would send this text to be allowed. Relic's server has the last word.
    public static func canBeSent(_ text: String) -> Bool {
        (try? ProjectArguments.email(text)) != nil
    }
}

/// What the CLI said after it allowed an email.
public struct AllowedEmailAnswer: Equatable, Sendable {
    /// As the server stores it, in lowercase.
    public let email: String
    /// False when this account has no keys yet, so that nobody can share with it.
    public let hasKeys: Bool

    public init(email: String, hasKeys: Bool) {
        self.email = email
        self.hasKeys = hasKeys
    }
}

public struct AllowedEmailList: Equatable, Sendable {
    /// The newest first, as the CLI prints them.
    public var emails: [AllowedEmail]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(emails: [AllowedEmail], omitted: Int = 0) {
        self.emails = emails
        self.omitted = omitted
    }
}

/// Decodes `relic member allowed --json`.
enum AllowedEmailDecoder {
    /// The server keeps 100 for each account.
    static let maxEmails = 1_000

    private struct Raw: Decodable {
        let allowed: [CLIDocument.Row<RawEmail>]
    }

    private struct RawEmail: Decodable {
        let email: String
        let allowedAt: String
    }

    static func decode(_ data: Data, maxBytes: Int) throws(VaultListDecodingError) -> AllowedEmailList {
        let rows = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes).allowed
        guard rows.count <= maxEmails else { throw .tooManyItems }
        var omitted = 0
        var seen = Set<String>()
        var emails: [AllowedEmail] = []
        for row in rows {
            // The email is shown and sent back. The server stores visible ASCII only, so anything else isn't from
            // there, and could look like another email on screen.
            guard let raw = row.value, raw.email.utf8.allSatisfy({ (0x21...0x7E).contains($0) }),
                  (try? ProjectArguments.email(raw.email)) == raw.email, let date = try? CLIDocument.date(raw.allowedAt)
            else {
                omitted += 1
                continue
            }
            guard seen.insert(raw.email).inserted else { continue }
            emails.append(AllowedEmail(email: raw.email, allowedAt: date))
        }
        try CLIDocument.requireReadableRows(emails.count, of: rows.count)
        return AllowedEmailList(emails: emails, omitted: omitted)
    }
}
