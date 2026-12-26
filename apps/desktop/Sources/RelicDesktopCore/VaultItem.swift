import Foundation

public enum CredentialKind: String, CaseIterable, Sendable, Codable {
    case api
    case login
    case secret

    public var displayName: String {
        switch self {
        case .api: "API Key"
        case .login: "Login"
        case .secret: "Secret"
        }
    }

    public var symbolName: String {
        switch self {
        case .api: "key.horizontal"
        case .login: "person.badge.key"
        case .secret: "lock.doc"
        }
    }
}

/// Expiry is independent of the edit timestamp. Link changes aren't credential rotations.
public struct VaultExpiry: Hashable, Sendable {
    public enum Status: Sendable, Equatable {
        case expired, dueSoon, unreadable, later, undated

        public var needsReview: Bool {
            self == .expired || self == .dueSoon || self == .unreadable
        }
    }

    public let date: Date?
    public let certificateUnreadable: Bool

    public init(date: Date?, certificateUnreadable: Bool = false) {
        self.date = date
        self.certificateUnreadable = certificateUnreadable
    }

    public func status(at now: Date) -> Status {
        if let date {
            let remaining = date.timeIntervalSince(now)
            if remaining <= 0 { return .expired }
            // Match the rolling 30 × 24-hour window of `relic vault health`, including across DST.
            if remaining <= 30 * 86_400 { return .dueSoon }
        }
        if certificateUnreadable { return .unreadable }
        return date == nil ? .undated : .later
    }
}

/// Metadata for one private vault item. Never carries a field value.
public struct VaultItem: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let kindRawValue: String
    public let revision: Int
    public let updatedAt: Date
    public let linkCount: Int
    /// Nil only when the CLI doesn't support the optional expiry metadata.
    public let expiry: VaultExpiry?

    public init(id: String, name: String, kind: String, revision: Int, updatedAt: Date,
                linkCount: Int, expiry: VaultExpiry? = nil) {
        self.id = id
        self.name = name
        self.kindRawValue = kind
        self.revision = revision
        self.updatedAt = updatedAt
        self.linkCount = linkCount
        self.expiry = expiry
    }

    public var kind: CredentialKind? { CredentialKind(rawValue: kindRawValue) }

    public var kindDisplayName: String {
        switch kindRawValue {
        case "ssh": "SSH key"
        case "note": "Secure note"
        default: kind?.displayName ?? kindRawValue.capitalized
        }
    }

    public var symbolName: String { Self.symbolName(forKind: kindRawValue) }

    static func symbolName(forKind rawValue: String) -> String {
        switch rawValue {
        case "database": "cylinder"
        case "certificate": "checkmark.seal"
        case "ssh": "terminal"
        case "file": "doc"
        case "note": "note.text"
        default: CredentialKind(rawValue: rawValue)?.symbolName ?? "questionmark.square.dashed"
        }
    }
}

public struct VaultList: Equatable, Sendable {
    public let items: [VaultItem]
    /// Rows that broke a rule and were left out.
    public let omitted: Int

    public init(items: [VaultItem], omitted: Int = 0) {
        self.items = items
        self.omitted = omitted
    }
}

public enum VaultListDecodingError: Error, Equatable, Sendable {
    case tooLarge
    case malformed
    case tooManyItems
    case invalidField(String)
}

/// Decodes `relic vault list --json`. Only the documented metadata keys are read;
/// anything else in the payload (including value-like keys) is ignored and dropped. An odd row is left
/// out and counted, as in `CLIDocument`.
public enum VaultListDecoder {
    public static let defaultMaxBytes = 8 * 1024 * 1024
    public static let defaultMaxItems = 10_000

    private struct Raw: Decodable {
        let id: String
        let name: String
        let kind: String
        let revision: Double
        let updatedAt: Double
        let linkCount: Double
        let expiresAt: String?
        let certificateUnreadable: Bool?
    }

    public static func decode(
        _ data: Data,
        maxBytes: Int = defaultMaxBytes,
        maxItems: Int = defaultMaxItems
    ) throws(VaultListDecodingError) -> VaultList {
        let rows = try CLIDocument.decode([CLIDocument.Row<Raw>].self, from: data, maxBytes: maxBytes)
        guard rows.count <= maxItems else { throw .tooManyItems }

        let timestamp = ISO8601DateFormatter()
        timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var omitted = 0
        var seen = Set<String>()
        var items: [VaultItem] = []
        items.reserveCapacity(rows.count)
        for row in rows {
            guard let raw = row.value, let item = try? validated(raw, timestamp) else {
                omitted += 1
                continue
            }
            if seen.insert(item.id).inserted { items.append(item) }
        }
        try CLIDocument.requireReadableRows(items.count, of: rows.count)
        return VaultList(items: items, omitted: omitted)
    }

    private static func validated(
        _ raw: Raw, _ timestamp: ISO8601DateFormatter
    ) throws(VaultListDecodingError) -> VaultItem {
        guard isReference(raw.id) else { throw .invalidField("id") }
        let kind = raw.kind
        guard !kind.isEmpty, kind.count <= 64, !kind.unicodeScalars.contains(where: isUnsafeScalar) else {
            throw .invalidField("kind")
        }
        guard raw.name.count <= 1024 else { throw .invalidField("name") }
        guard raw.updatedAt.isFinite, raw.updatedAt >= 0, raw.updatedAt < 1e15 else {
            throw .invalidField("updatedAt")
        }
        var expiry: VaultExpiry?
        if let unreadable = raw.certificateUnreadable {
            guard !unreadable || kind == "certificate" else { throw .invalidField("certificateUnreadable") }
            var date: Date?
            if let text = raw.expiresAt {
                // After the year 9999 the CLI prints `+010000-…`.
                guard text.utf8.count == 24, let parsed = timestamp.date(from: text),
                      timestamp.string(from: parsed) == text else { throw .invalidField("expiresAt") }
                date = parsed
            }
            expiry = VaultExpiry(date: date, certificateUnreadable: unreadable)
        } else if raw.expiresAt != nil {
            throw .invalidField("certificateUnreadable")
        }
        return VaultItem(
            id: raw.id,
            name: displaySafe(raw.name),
            kind: kind,
            revision: try integer(raw.revision, field: "revision"),
            updatedAt: Date(timeIntervalSince1970: raw.updatedAt / 1000),
            linkCount: try integer(raw.linkCount, field: "linkCount"),
            expiry: expiry
        )
    }

    static func integer(_ value: Double, field: String) throws(VaultListDecodingError) -> Int {
        guard value.isFinite, value >= 0, value <= 1e12, value.rounded() == value else {
            throw .invalidField(field)
        }
        return Int(value)
    }

    /// Mirrors the CLI's reference format: `^[A-Za-z0-9_-]{1,128}$`.
    public static func isReference(_ id: String) -> Bool {
        (1...128).contains(id.utf8.count) && id.utf8.allSatisfy { byte in
            (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A)
                || byte == 0x5F || byte == 0x2D
        }
    }

    /// Control characters, line breaks and bidirectional overrides that could spoof a name.
    static func isUnsafeScalar(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .control, .lineSeparator, .paragraphSeparator:
            return true
        default:
            switch scalar.value {
            case 0x061C, 0x200E, 0x200F, 0x202A...0x202E, 0x2066...0x2069:
                return true
            default:
                return false
            }
        }
    }

    /// False for text of which nothing can be seen: spaces, unsafe characters and zero-width ones.
    static func hasVisibleScalar(_ text: some StringProtocol) -> Bool {
        text.unicodeScalars.contains {
            !isUnsafeScalar($0) && !$0.properties.isWhitespace && $0.properties.generalCategory != .format
        }
    }

    static func displaySafe(_ name: String) -> String {
        var scalars = String.UnicodeScalarView()
        for scalar in name.unicodeScalars {
            scalars.append(isUnsafeScalar(scalar) ? " " : scalar)
        }
        let cleaned = String(scalars).trimmingCharacters(in: .whitespaces)
        return hasVisibleScalar(cleaned) ? cleaned : "Untitled"
    }
}
