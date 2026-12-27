import Foundation

/// One secret that isn't as it was at an earlier time. The CLI prints no ID of a secret, and a key can be there
/// more than once, so a row is known by its place in the comparison.
public struct TimelineRow: Identifiable, Equatable, Sendable {
    public enum Status: String, Sendable {
        case changed
        /// Deleted since then.
        case removed
        case renamed
        /// The history can't tell how it was.
        case unavailable
        case added
    }

    public enum Change: String, CaseIterable, Sendable {
        case value
        case scope
        case type = "valueType"
    }

    /// Why the CLI doesn't restore it.
    public enum Block: String, Sendable {
        case wouldDelete = "would_delete"
        case renamed
        case nameInUse = "name_in_use"
        case retiredKey = "retired_key"
        case scopeChange = "scope_change"
        case unavailable
        /// A reason of a newer CLI.
        case other
    }

    /// Why the history can't tell.
    public enum Gap: String, Sendable {
        case pruned
        case purged
        case versionGap = "version_gap"
        case restoredUnrecorded = "restored_unrecorded"
        case unrecordedChange = "unrecorded_change"
        case inconsistent
        case tooMuchHistory = "too_much_history"
        /// A reason of a newer CLI, or none.
        case other
    }

    public let id: Int
    public let key: ListedName
    /// The name at that time. Nil when it was the same one.
    public let nameThen: ListedName?
    public let status: Status
    public let isDeleted: Bool
    /// In the order of `Change`. Only a changed or renamed secret has any.
    public let changes: [Change]
    /// The version that was current then. Nil when there was none, or when nobody can tell.
    public let version: Int?
    public let blocked: Block?
    /// Set exactly for `.unavailable`.
    public let unavailable: Gap?
    /// True when the CLI restores it and its key means this one row in `--restore`.
    public let isRestorable: Bool

    public init(id: Int, key: String, nameThen: String? = nil, status: Status, isDeleted: Bool = false,
                changes: [Change] = [], version: Int? = nil, blocked: Block? = nil, unavailable: Gap? = nil,
                isRestorable: Bool = false) {
        self.id = id
        self.key = ListedName(key)
        self.nameThen = nameThen.map(ListedName.init)
        self.status = status
        self.isDeleted = isDeleted
        self.changes = changes
        self.version = version
        self.blocked = blocked
        self.unavailable = unavailable
        self.isRestorable = isRestorable
    }
}

/// How one place differs from an earlier time: the root of an environment without its folders, or one folder.
/// Names and version numbers only. Two answers about the same state are equal.
public struct TimelineComparison: Equatable, Sendable {
    /// Of the server, for one restore.
    public static let maxRestored = 100

    public let projectID: String
    /// Safe to show, as `folder` is.
    public let environment: String
    /// Nil for the root.
    public let folder: String?
    public let at: Date
    /// Whether the person may restore. It says nothing about their plan.
    public let canRestore: Bool
    /// How many versions of a secret the plan keeps.
    public let retentionLimit: Int
    /// When a key rotation last cleared the project's history.
    public let historyPurgedAt: Date?
    /// How many are the same as then.
    public let unchanged: Int
    /// All others, in the CLI's order.
    public let rows: [TimelineRow]
    /// Rows that broke a rule and were left out.
    public let omitted: Int

    public init(projectID: String, environment: String, folder: String? = nil, at: Date, canRestore: Bool = true,
                retentionLimit: Int = 50, historyPurgedAt: Date? = nil, unchanged: Int = 0, rows: [TimelineRow] = [],
                omitted: Int = 0) {
        self.projectID = projectID
        self.environment = environment
        self.folder = folder
        self.at = at
        self.canRestore = canRestore
        self.retentionLimit = retentionLimit
        self.historyPurgedAt = historyPurgedAt
        self.unchanged = unchanged
        self.rows = rows
        self.omitted = omitted
    }
}

/// The rules of `--restore=A,B`, where a name stands for a row.
enum TimelineRestore {
    /// The CLI splits the list at commas, trims each part, refuses `*` and reads `KEY@2` as version 2 of `KEY`.
    static func canName(_ key: String) -> Bool {
        guard ListedName.isArgument(key), !key.unicodeScalars.contains(where: { ",*@".unicodeScalars.contains($0) }),
              let first = key.unicodeScalars.first, let last = key.unicodeScalars.last
        else { return false }
        return !isTrimmed(first) && !isTrimmed(last)
    }

    /// What `trim()` takes off in JavaScript.
    private static func isTrimmed(_ scalar: Unicode.Scalar) -> Bool {
        scalar.properties.isWhitespace || scalar.value == 0xFEFF
    }
}

/// Decodes `relic timeline --json`, of a comparison and of a restore.
enum TimelineDecoder {
    static let defaultMaxBytes = 2 * 1024 * 1024
    /// The server refuses to compare more secrets, deleted ones included.
    static let maxRows = 500

    private struct Raw: Decodable {
        let projectId: String
        let environment: String
        let folder: String?
        let at: String
        let retentionLimit: Int
        let historyPurgedAt: String?
        let canRestore: Bool
        let secrets: [RawEntry]
    }

    /// A row, and what the CLI matches a name against. It does that also with a row that the app can't read.
    private struct RawEntry: Decodable {
        struct Match: Decodable {
            let status: String
            let keyAtTarget: String?
        }

        let row: RawRow?
        let match: Match?

        init(from decoder: any Decoder) throws {
            row = try? RawRow(from: decoder)
            match = try? Match(from: decoder)
        }

        /// Swift compares two spellings of one text as equal, and the CLI doesn't.
        var restoreName: [UInt8]? {
            guard let match, match.status == "changed" || match.status == "removed" else { return nil }
            return match.keyAtTarget.map { Array($0.utf8) }
        }
    }

    private struct RawRow: Decodable {
        struct Target: Decodable {
            let version: Int
        }

        let key: String
        let keyAtTarget: String?
        let status: String
        let isDeleted: Bool
        let changes: [String]
        let restorable: Bool
        let blockedReason: String?
        let unavailableReason: String?
        let target: Target?
    }

    static func decode(_ data: Data, expecting place: PlaceAddress, at: Date,
                       maxBytes: Int = defaultMaxBytes) throws(VaultListDecodingError) -> TimelineComparison {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        try require(raw.projectId, raw.environment, raw.folder, raw.at, describe: place, at)
        guard raw.retentionLimit >= 0 else { throw .invalidField("retentionLimit") }
        guard raw.secrets.count <= maxRows else { throw .tooManyItems }

        let names = Dictionary(raw.secrets.compactMap(\.restoreName).map { ($0, 1) }, uniquingKeysWith: +)
        var unchanged = 0, omitted = 0
        var rows: [TimelineRow] = []
        for entry in raw.secrets {
            guard let found = entry.row, VaultListDecoder.hasVisibleScalar(found.key) else {
                omitted += 1
                continue
            }
            let isOnlyMatch = entry.restoreName.map { names[$0] == 1 } ?? false
            if found.status == "unchanged" {
                unchanged += 1
            } else if let row = row(found, id: rows.count, isOnlyMatch: isOnlyMatch) {
                rows.append(row)
            } else {
                omitted += 1
            }
        }
        try CLIDocument.requireReadableRows(rows.count + unchanged, of: raw.secrets.count)
        var purgedAt: Date?
        if let text = raw.historyPurgedAt { purgedAt = try CLIDocument.date(text) }
        return TimelineComparison(
            projectID: raw.projectId, environment: CLIDocument.label(raw.environment),
            folder: raw.folder.map(CLIDocument.label), at: at, canRestore: raw.canRestore,
            retentionLimit: raw.retentionLimit, historyPurgedAt: purgedAt, unchanged: unchanged, rows: rows,
            omitted: omitted)
    }

    /// Nil for a status or a change that the app doesn't know.
    private static func row(_ raw: RawRow, id: Int, isOnlyMatch: Bool) -> TimelineRow? {
        guard let status = TimelineRow.Status(rawValue: raw.status) else { return nil }
        let changes = raw.changes.compactMap(TimelineRow.Change.init)
        guard changes.count == raw.changes.count, status != .changed || !changes.isEmpty else { return nil }
        let hadThisName = RelicCLIClient.isSameText(raw.keyAtTarget, raw.key)
        let version = raw.target.flatMap { $0.version > 0 ? $0.version : nil }
        return TimelineRow(
            id: id, key: raw.key, nameThen: hadThisName ? nil : raw.keyAtTarget, status: status,
            isDeleted: raw.isDeleted, changes: TimelineRow.Change.allCases.filter(changes.contains), version: version,
            blocked: raw.blockedReason.map { TimelineRow.Block(rawValue: $0) ?? .other },
            unavailable: status == .unavailable
                ? raw.unavailableReason.flatMap(TimelineRow.Gap.init) ?? .other : nil,
            isRestorable: (status == .changed || status == .removed) && raw.restorable && version != nil
                && raw.blockedReason == nil && hadThisName && isOnlyMatch && TimelineRestore.canName(raw.key))
    }

    // MARK: A restore

    private struct RawResult: Decodable {
        struct Restored: Decodable {
            let key: String
            let version: Int
            let wasDeleted: Bool
            let explicit: Bool
        }

        let projectId: String
        let environment: String
        let folder: String?
        let at: String
        let restored: [Restored]
    }

    /// Throws unless the answer is about exactly these rows, in any order.
    static func requireRestored(_ rows: [TimelineRow], in data: Data, expecting place: PlaceAddress, at: Date,
                                maxBytes: Int = defaultMaxBytes) throws(VaultListDecodingError) {
        let raw = try CLIDocument.decode(RawResult.self, from: data, maxBytes: maxBytes)
        try require(raw.projectId, raw.environment, raw.folder, raw.at, describe: place, at)
        guard raw.restored.count == rows.count else { throw .invalidField("restored") }
        let restored = Dictionary(raw.restored.map { (Array($0.key.utf8), $0) }) { first, _ in first }
        for row in rows {
            guard let entry = restored[Array(row.key.exact.utf8)], entry.version == row.version,
                  entry.wasDeleted == row.isDeleted, !entry.explicit
            else { throw .invalidField("restored") }
        }
    }

    // MARK: Both

    private static func require(_ projectID: String, _ environment: String, _ folder: String?, _ time: String,
                                describe place: PlaceAddress, _ at: Date) throws(VaultListDecodingError) {
        guard RelicCLIClient.isSameText(projectID, place.projectID) else { throw .invalidField("projectId") }
        // The server finds a place by a simplified form of its name, so the answer has to have the name itself.
        guard RelicCLIClient.isSameText(environment, place.environment) else { throw .invalidField("environment") }
        guard RelicCLIClient.isSameText(folder, place.folder) else { throw .invalidField("folder") }
        guard try CLIDocument.date(time) == at else { throw .invalidField("at") }
    }
}

// MARK: Commands

extension RelicCLIClient {
    static let earlierTimeSentence = "Choose an earlier time."
    /// Up to two more look up a name that the CLI takes for an ID.
    private static let requestsForNames = 2

    public func timeline(of place: PlaceAddress, at: Date) async throws -> TimelineComparison {
        let at = ProjectArguments.wholeSeconds(at)
        let arguments = try ProjectArguments.timeline(of: place, at: at)
        let result = try await execute(arguments: arguments, input: nil,
                                       timeout: limits.timeout(requests: 1 + Self.requestsForNames),
                                       outputLimit: limits.timelineOutputLimit)
        guard result.status == 0 else { throw Self.failure(of: result, naming: Self.timeRefusal) }
        guard let comparison = try? TimelineDecoder.decode(result.stdout, expecting: place, at: at,
                                                           maxBytes: limits.timelineOutputLimit)
        else { throw VaultError.invalidOutput }
        return comparison
    }

    public func restoreTimeline(_ rows: [TimelineRow], of place: PlaceAddress, at: Date) async throws {
        let at = ProjectArguments.wholeSeconds(at)
        let arguments = try ProjectArguments.restoreTimeline(rows.map(\.key.exact), of: place, at: at)
        let result = try await started {
            try await execute(arguments: arguments, input: nil,
                              timeout: limits.timeout(requests: 2 + Self.requestsForNames),
                              outputLimit: limits.timelineOutputLimit)
        }
        try requireChange(result, naming: Self.restoreRefusal)
        guard (try? TimelineDecoder.requireRestored(rows, in: result.stdout, expecting: place, at: at,
                                                    maxBytes: limits.timelineOutputLimit)) != nil
        else { throw VaultError.outcomeUnknown }
    }

    /// The app sends no time after this Mac's. The server's clock can be behind it, and has its own sentence.
    private static func timeRefusal(_ error: ErrorBody) -> VaultError? {
        let sentences = ["--at must be a time in the past", "The target time must be a valid time in the past"]
        guard error.code == "invalid_option", sentences.contains(error.message) else { return nil }
        return .invalidInput(earlierTimeSentence)
    }

    /// The app has just compared, and sends only names that could be restored then. So a refused name means
    /// that something changed since.
    static func restoreRefusal(_ error: ErrorBody) -> VaultError? {
        if let refusal = timeRefusal(error) { return refusal }
        let text = error.message
        let hasChanged = switch error.code {
        case "invalid_option":
            text.hasPrefix("Cannot restore ") || text.hasPrefix("The state of ")
                || text.hasSuffix("; nothing to restore.") || (text.contains(" is not in ") && text.hasSuffix("Z."))
                || text == "A selected secret is not in this location"
        case "failed":
            (text.hasPrefix("Cannot restore ") && text.hasSuffix(". Nothing was restored."))
                || text.hasSuffix(" changed after the plan was made. Review the timeline again; nothing was restored.")
                || text == "The project key changed. Reload the project and try again."
        default:
            false
        }
        return hasChanged ? .reviewChanged : nil
    }
}
