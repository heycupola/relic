import Foundation

/// The age of one secret's value and the policy that applies to it.
public struct SecretRotation: Hashable, Sendable {
    public enum Status: String, Sendable {
        case ok
        case dueSoon = "due_soon"
        case overdue
        case noPolicy = "no_policy"
    }

    public enum PolicySource: String, Sendable {
        case secret
        case environment
    }

    public let status: Status
    public let ageDays: Int
    public let valueChangedAt: Date
    public let rotateEveryDays: Int?
    public let policySource: PolicySource?
    public let dueAt: Date?

    public init(status: Status, ageDays: Int, valueChangedAt: Date, rotateEveryDays: Int? = nil,
                policySource: PolicySource? = nil, dueAt: Date? = nil) {
        self.status = status
        self.ageDays = ageDays
        self.valueChangedAt = valueChangedAt
        self.rotateEveryDays = rotateEveryDays
        self.policySource = policySource
        self.dueAt = dueAt
    }
}

extension SecretRotation {
    /// Whole calendar days from today to `dueAt`. Negative when overdue, 0 on the due day, nil without a due date.
    public func daysUntilDue(now: Date, calendar: Calendar = .current) -> Int? {
        guard let dueAt else { return nil }
        return calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: dueAt)).day
    }
}

/// A secret whose value is, or soon will be, older than its policy allows.
public struct DueSecret: Identifiable, Hashable, Sendable {
    public var id: SecretRef { ref }
    public let ref: SecretRef
    public let key: ListedName
    public let environment: ListedName
    public let folder: ListedName?
    public let rotation: SecretRotation

    public init(ref: SecretRef, key: ListedName, environment: ListedName, folder: ListedName? = nil,
                rotation: SecretRotation) {
        self.ref = ref
        self.key = key
        self.environment = environment
        self.folder = folder
        self.rotation = rotation
    }

    /// Overdue first, the longest overdue on top. Then due soon, the nearest first.
    static func isBefore(_ left: DueSecret, _ right: DueSecret) -> Bool {
        let overdue = [left, right].map { $0.rotation.status == .overdue }
        if overdue[0] != overdue[1] { return overdue[0] }
        let dates = [left, right].map { $0.rotation.dueAt ?? .distantFuture }
        if dates[0] != dates[1] { return dates[0] < dates[1] }
        if left.key != right.key { return ListedName.isBefore(left.key, right.key) }
        if left.environment != right.environment { return ListedName.isBefore(left.environment, right.environment) }
        return (left.folder?.exact ?? "") < (right.folder?.exact ?? "")
    }
}

/// The rotation state of every secret in a project.
public struct RotationReport: Equatable, Sendable {
    /// Keyed by the environment's exact name, because the CLI prints no ID.
    public let environments: [String: [SecretID: SecretRotation]]
    /// Rows that broke a rule and were left out.
    public let omitted: Int

    public init(environments: [String: [SecretID: SecretRotation]], omitted: Int = 0) {
        self.environments = environments
        self.omitted = omitted
    }
}

/// Decodes `relic rotation status --json`. Only the documented keys are read.
public enum RotationReportDecoder {
    public static let defaultMaxBytes = 32 * 1024 * 1024
    /// The backend allows 32 environments with 1,024 secrets each.
    public static let maxSecrets = 40_000
    public static let intervalRange = 1...3_650

    private struct Raw: Decodable {
        let projectId: String
        let secrets: [CLIDocument.Row<RawSecret>]
    }

    private struct RawSecret: Decodable {
        let key: String
        let environment: String
        let folder: String?
        let ageDays: Double
        let valueChangedAt: String
        let rotateEveryDays: Double?
        let policySource: String?
        let status: String
        let dueAt: String?
    }

    public static func decode(
        _ data: Data, expecting projectID: String, maxBytes: Int = defaultMaxBytes
    ) throws(VaultListDecodingError) -> RotationReport {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.projectId == projectID else { throw .invalidField("projectId") }
        guard raw.secrets.count <= maxSecrets else { throw .tooManyItems }

        var omitted = 0
        var environments: [String: [SecretID: SecretRotation]] = [:]
        for row in raw.secrets {
            guard let entry = row.value, let rotation = try? validated(entry) else {
                omitted += 1
                continue
            }
            environments[entry.environment, default: [:]][SecretID(folder: entry.folder, key: entry.key)] = rotation
        }
        try CLIDocument.requireReadableRows(environments.count, of: raw.secrets.count)
        return RotationReport(environments: environments, omitted: omitted)
    }

    private static func validated(_ raw: RawSecret) throws(VaultListDecodingError) -> SecretRotation {
        guard let status = SecretRotation.Status(rawValue: raw.status) else { throw .invalidField("status") }
        var source: SecretRotation.PolicySource?
        if let text = raw.policySource {
            source = SecretRotation.PolicySource(rawValue: text)
            guard source != nil else { throw .invalidField("policySource") }
        }
        var days: Int?
        if let interval = raw.rotateEveryDays { days = try Self.interval(interval) }
        var dueAt: Date?
        if let text = raw.dueAt { dueAt = try CLIDocument.date(text) }
        return SecretRotation(
            status: status,
            ageDays: try VaultListDecoder.integer(raw.ageDays, field: "ageDays"),
            valueChangedAt: try CLIDocument.date(raw.valueChangedAt),
            rotateEveryDays: days,
            policySource: source,
            dueAt: dueAt
        )
    }

    static func interval(_ value: Double) throws(VaultListDecodingError) -> Int {
        let days = try VaultListDecoder.integer(value, field: "rotateEveryDays")
        guard intervalRange.contains(days) else { throw .invalidField("rotateEveryDays") }
        return days
    }
}
