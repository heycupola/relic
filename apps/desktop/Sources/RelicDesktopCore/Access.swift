import Foundation

public enum AccessDuration: String, CaseIterable, Sendable {
    case m15 = "15m"
    case m30 = "30m"
    case h1 = "1h"
    case h2 = "2h"
    case h4 = "4h"
    case h8 = "8h"
    case h24 = "24h"

    var milliseconds: Int {
        switch self {
        case .m15: 15 * 60_000
        case .m30: 30 * 60_000
        case .h1: 60 * 60_000
        case .h2: 2 * 60 * 60_000
        case .h4: 4 * 60 * 60_000
        case .h8: 8 * 60 * 60_000
        case .h24: 24 * 60 * 60_000
        }
    }

    /// The CLI ends an override after four hours at the latest.
    public static let forOverride: [AccessDuration] = [.m15, .m30, .h1, .h2, .h4]
}

/// What the access sheet asks for.
public struct AccessAsk: Equatable, Sendable {
    public static let maxReasonLength = 200

    public var secret: SecretRef
    /// All secrets of the secret's place: its folder, or the environment's root.
    public var allKeys: Bool
    public var duration: AccessDuration
    /// May be empty for a request.
    public var reason: String

    public init(secret: SecretRef, allKeys: Bool = false, duration: AccessDuration, reason: String = "") {
        self.secret = secret
        self.allKeys = allKeys
        self.duration = duration
        self.reason = reason
    }
}

/// A request to read values, or the grant that it became.
public struct AccessRequest: Identifiable, Equatable, Sendable {
    public struct Requester: Equatable, Sendable {
        public let email: String?
        public let name: String?
        public let isEmailVerified: Bool

        public init(email: String?, name: String? = nil, isEmailVerified: Bool) {
            self.email = email
            self.name = name
            self.isEmailVerified = isEmailVerified
        }
    }

    public let id: String
    /// False while it waits.
    public let isGranted: Bool
    /// False for somebody outside of the project, who gets the values and never the project key.
    public let isFromMember: Bool
    /// What people chose is safe to show here. Comparing uses the exact text, which `place` has.
    public var environment: String { place.environment.display }
    public var folder: String? { place.folder?.display }
    /// Empty with `allKeys`.
    public var keys: [String] { exactKeys.map(\.display) }
    public let allKeys: Bool
    /// The person gave it to themselves, with a reason.
    public let isOverride: Bool
    public let reason: String?
    public let requestedDuration: TimeInterval
    /// Nil when the CLI doesn't say, as 0.16.1 for the person's own rows.
    public let createdAt: Date?
    /// When nobody can answer the request any more, or when the grant ends.
    public let endsAt: Date
    public let readCount: Int
    /// Nil on the person's own row.
    public let requester: Requester?
    public let isMine: Bool

    struct Place: Equatable, Sendable {
        let environment: ListedName
        /// Nil for the root.
        let folder: ListedName?
        /// Nil on a CLI that reports names only.
        let environmentID: String?
        let folderID: String?
    }

    let place: Place
    let exactKeys: [ListedName]

    public init(id: String, isGranted: Bool, isFromMember: Bool = true, environment: String, folder: String? = nil,
                environmentID: String? = nil, folderID: String? = nil, keys: [String] = [], allKeys: Bool = false,
                isOverride: Bool = false, reason: String? = nil, requestedDuration: TimeInterval, createdAt: Date?,
                endsAt: Date, readCount: Int = 0, requester: Requester? = nil, isMine: Bool) {
        self.id = id
        self.isGranted = isGranted
        self.isFromMember = isFromMember
        self.place = Place(environment: ListedName(environment), folder: folder.map(ListedName.init),
                           environmentID: environmentID, folderID: folderID)
        self.exactKeys = keys.map(ListedName.init)
        self.allKeys = allKeys
        self.isOverride = isOverride
        self.reason = reason
        self.requestedDuration = requestedDuration
        self.createdAt = createdAt
        self.endsAt = endsAt
        self.readCount = readCount
        self.requester = requester
        self.isMine = isMine
    }

    func isIn(_ listed: ProjectEnvironment) -> Bool {
        if let id = place.environmentID { return id == listed.id }
        return Self.isSameName(place.environment.exact, listed.name.exact)
    }

    /// Whether it names this secret's exact place and its key. The root doesn't cover a folder, and a
    /// folder doesn't cover the root.
    func covers(_ secret: SecretID, in listed: ProjectEnvironment) -> Bool {
        guard isIn(listed), isPlace(of: secret, in: listed) else { return false }
        return allKeys || exactKeys.contains { $0.exact == secret.key }
    }

    private func isPlace(of secret: SecretID, in listed: ProjectEnvironment) -> Bool {
        guard let folder = secret.folder else { return place.folder == nil && place.folderID == nil }
        if let id = place.folderID { return listed.folders.contains { $0.id == id && $0.name.exact == folder } }
        return place.folder.map { Self.isSameName($0.exact, folder) } ?? false
    }

    /// The CLI and the server find a place by its name without regard to case.
    static func isSameName(_ left: String, _ right: String) -> Bool {
        left.lowercased() == right.lowercased()
    }
}

public struct AccessList: Equatable, Sendable {
    /// What waits and what is granted. Closed requests aren't in it.
    public var requests: [AccessRequest]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(requests: [AccessRequest], omitted: Int = 0) {
        self.requests = requests
        self.omitted = omitted
    }
}

/// Whether the person can read one secret now.
public enum ReadAccess: Equatable, Sendable {
    /// The environment isn't protected, or the CLI doesn't report protection.
    case open
    case checking
    case unknown(VaultError)
    /// `alone` when the project has nobody else who could approve a request.
    case none(alone: Bool)
    case requested(AccessRequest)
    case granted(AccessRequest)
}

/// Decodes `relic access list --json`, and the answer of `access request` and `access override`.
enum AccessDecoder {
    static let maxRequests = 4_096
    private static let closed: Set<String> = ["denied", "revoked", "cancelled", "expired", "invalidated"]

    /// Times are milliseconds since 1970 here, and ISO text in the other commands.
    fileprivate struct Raw: Decodable {
        let id: String
        let status: String
        let projectId: String
        let environment: String
        let folder: String?
        let keys: [String]
        let kind: String
        let allKeys: Bool
        let requestedDurationMs: Double
        let pendingUntil: Double
        let expiresAt: Double?
        /// CLI 0.16.1 doesn't print it for the person's own requests.
        let createdAt: Double?
        let requester: Requester?
        // Read like rows, so that a wrong type costs only the key.
        let via: CLIDocument.Row<String>?
        let reason: CLIDocument.Row<String>?
        let fetchCount: CLIDocument.Row<Double>?
        let environmentId: CLIDocument.Row<String>?
        let folderId: CLIDocument.Row<String>?

        struct Requester: Decodable {
            let email: String?
            let name: String?
            let emailVerified: Bool
        }
    }

    private struct RawID: Decodable { let id: String }

    private struct RawList: Decodable {
        let incoming: [CLIDocument.Row<Raw>]
        let outgoing: [CLIDocument.Row<Raw>]
    }

    /// The same rows once more, for the IDs of those that can't be read as a whole.
    private struct RawIDs: Decodable {
        let incoming: [CLIDocument.Row<RawID>]
        let outgoing: [CLIDocument.Row<RawID>]
    }

    static func decode(_ data: Data, expecting projectID: String,
                       maxBytes: Int) throws(VaultListDecodingError) -> AccessList {
        let list = try CLIDocument.decode(RawList.self, from: data, maxBytes: maxBytes)
        let ids = try CLIDocument.decode(RawIDs.self, from: data, maxBytes: maxBytes)
        let total = list.incoming.count + list.outgoing.count
        guard total <= maxRequests else { throw .tooManyItems }

        // An owner's own requests are in both lists. `incoming` has more to say about them.
        let mine = Set(ids.outgoing.compactMap(\.value?.id))
        let rows = zip(list.incoming + list.outgoing, ids.incoming + ids.outgoing)
        var requests: [AccessRequest] = []
        var known = Set<String>()
        var unreadable = Set<String>()
        var unnamed = 0
        for (row, id) in rows {
            guard let id = id.value?.id, VaultListDecoder.isReference(id) else {
                unnamed += 1
                continue
            }
            guard !known.contains(id) else { continue }
            guard let raw = row.value, raw.projectId == projectID else {
                unreadable.insert(id)
                continue
            }
            if closed.contains(raw.status) {
                known.insert(id)
            } else if let request = try? request(raw, isMine: mine.contains(id), createdAt: nil) {
                known.insert(id)
                requests.append(request)
            } else {
                unreadable.insert(id)
            }
        }
        try CLIDocument.requireReadableRows(known.count, of: total)
        return AccessList(requests: requests, omitted: unnamed + unreadable.subtracting(known).count)
    }

    /// The person's own new request. Throws when it isn't about this place.
    static func decodeOwn(_ data: Data, expecting secret: SecretAddress, allKeys: Bool, now: Date,
                          maxBytes: Int) throws(VaultListDecodingError) -> AccessRequest {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.projectId == secret.projectID else { throw .invalidField("projectId") }
        guard AccessRequest.isSameName(raw.environment, secret.environment) else { throw .invalidField("environment") }
        guard raw.folder?.lowercased() == secret.folder?.lowercased() else { throw .invalidField("folder") }
        guard raw.allKeys == allKeys, allKeys || raw.keys == [secret.key] else { throw .invalidField("keys") }
        return try request(raw, isMine: true, createdAt: now)
    }

    private static func request(_ raw: Raw, isMine: Bool, createdAt: Date?) throws(VaultListDecodingError) -> AccessRequest {
        guard VaultListDecoder.isReference(raw.id) else { throw .invalidField("id") }
        let isGranted: Bool
        switch raw.status {
        case "pending": isGranted = false
        case "approved": isGranted = true
        default: throw .invalidField("status")
        }
        let isFromMember: Bool
        switch raw.kind {
        case "protected_read": isFromMember = true
        case "secrets": isFromMember = false
        default: throw .invalidField("kind")
        }
        // A row that names nothing must not read as one that asks for nothing.
        guard raw.allKeys || !raw.keys.isEmpty else { throw .invalidField("keys") }
        guard isMine || raw.requester != nil else { throw .invalidField("requester") }
        guard let end = isGranted ? raw.expiresAt : raw.pendingUntil else { throw .invalidField("expiresAt") }
        var created = createdAt
        if let milliseconds = raw.createdAt { created = try date(milliseconds) }
        guard (0...1e12).contains(raw.requestedDurationMs) else { throw .invalidField("requestedDurationMs") }
        return AccessRequest(
            id: raw.id, isGranted: isGranted, isFromMember: isFromMember, environment: raw.environment,
            folder: raw.folder, environmentID: raw.environmentId?.value, folderID: raw.folderId?.value,
            keys: raw.allKeys ? [] : raw.keys, allKeys: raw.allKeys, isOverride: raw.via?.value == "break_glass",
            reason: raw.reason?.value.flatMap(CLIDocument.visibleLabel),
            requestedDuration: raw.requestedDurationMs / 1000, createdAt: created, endsAt: try date(end),
            readCount: raw.fetchCount?.value.flatMap { try? VaultListDecoder.integer($0, field: "fetchCount") } ?? 0,
            requester: isMine ? nil : raw.requester.map {
                AccessRequest.Requester(email: $0.email.flatMap(CLIDocument.visibleLabel),
                                        name: $0.name.flatMap(CLIDocument.visibleLabel),
                                        isEmailVerified: $0.emailVerified)
            },
            isMine: isMine)
    }

    private static func date(_ milliseconds: Double) throws(VaultListDecodingError) -> Date {
        guard milliseconds > 0, milliseconds < 1e15 else { throw .invalidField("date") }
        return Date(timeIntervalSince1970: milliseconds / 1000)
    }
}
