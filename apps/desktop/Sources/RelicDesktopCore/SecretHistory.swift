import Foundation

/// One version of a secret, without its value.
public struct SecretVersion: Identifiable, Equatable, Sendable {
    public enum ChangeType: String, Sendable {
        case current
        case updated
        case deleted
        case restored
    }

    /// The row's position in the CLI's answer, newest first.
    public let id: Int
    /// Nil for a row that the CLI can't restore or reveal.
    public let version: Int?
    public let isCurrent: Bool
    public let changeType: ChangeType
    public let changedAt: Date
    public let changedBy: String

    public init(id: Int, version: Int?, isCurrent: Bool, changeType: ChangeType, changedAt: Date, changedBy: String) {
        self.id = id
        self.version = version
        self.isCurrent = isCurrent
        self.changeType = changeType
        self.changedAt = changedAt
        self.changedBy = changedBy
    }
}

public struct SecretHistory: Equatable, Sendable {
    public let isDeleted: Bool
    /// How many versions the account's plan keeps.
    public let retentionLimit: Int
    public let versions: [SecretVersion]
    /// Rows that broke a rule and were left out.
    public let omitted: Int

    public init(isDeleted: Bool, retentionLimit: Int, versions: [SecretVersion], omitted: Int = 0) {
        self.isDeleted = isDeleted
        self.retentionLimit = retentionLimit
        self.versions = versions
        self.omitted = omitted
    }
}

/// Decodes `relic history --json`. Values are read by `decodeValue` alone, and only one of them.
public enum SecretHistoryDecoder {
    public static let defaultMaxBytes = 256 * 1024
    /// 51 values of the maximum length take about 3 MiB as escaped JSON.
    public static let maxBytesWithValues = 8 * 1024 * 1024
    /// The backend keeps at most 50.
    public static let maxVersions = 200

    private struct Raw: Decodable {
        let key: String
        let environment: String
        let folder: String?
        let isDeleted: Bool
        let retentionLimit: Double
        let versions: [CLIDocument.Row<RawVersion>]
    }

    private struct RawVersion: Decodable {
        let version: Double?
        let current: Bool
        let changeType: String
        let changedAt: String
        let changedBy: String
    }

    private struct RawValues: Decodable {
        struct Version: Decodable {
            let version: Double?
            let value: String?
        }

        let key: String
        let environment: String
        let folder: String?
        let versions: [CLIDocument.Row<Version>]
    }

    public static func decode(
        _ data: Data, expecting address: SecretAddress, maxBytes: Int = defaultMaxBytes
    ) throws(VaultListDecodingError) -> SecretHistory {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        try require(address, key: raw.key, environment: raw.environment, folder: raw.folder)
        guard raw.versions.count <= maxVersions else { throw .tooManyItems }

        var omitted = 0
        var versions: [SecretVersion] = []
        for (index, row) in raw.versions.enumerated() {
            guard let entry = row.value, let version = try? validated(entry, id: index) else {
                omitted += 1
                continue
            }
            versions.append(version)
        }
        try CLIDocument.requireReadableRows(versions.count, of: raw.versions.count)
        return SecretHistory(
            isDeleted: raw.isDeleted,
            retentionLimit: try VaultListDecoder.integer(raw.retentionLimit, field: "retentionLimit"),
            versions: versions,
            omitted: omitted
        )
    }

    /// The value of one version from `relic history --json --reveal`. An older CLI prints all of them,
    /// and the others are dropped here. Nil when the version isn't there or has no value.
    static func decodeValue(
        ofVersion version: Int, in data: Data, expecting address: SecretAddress, maxBytes: Int = maxBytesWithValues
    ) throws(VaultListDecodingError) -> SecretValue? {
        let raw = try CLIDocument.decode(RawValues.self, from: data, maxBytes: maxBytes)
        try require(address, key: raw.key, environment: raw.environment, folder: raw.folder)
        guard raw.versions.count <= maxVersions else { throw .tooManyItems }
        return raw.versions.lazy.compactMap(\.value).first { $0.version == Double(version) }?.value.map(SecretValue.init)
    }

    private static func require(
        _ address: SecretAddress, key: String, environment: String, folder: String?
    ) throws(VaultListDecodingError) {
        guard key == address.key else { throw .invalidField("key") }
        guard environment == address.environment else { throw .invalidField("environment") }
        guard folder == address.folder else { throw .invalidField("folder") }
    }

    private static func validated(_ raw: RawVersion, id: Int) throws(VaultListDecodingError) -> SecretVersion {
        guard let changeType = SecretVersion.ChangeType(rawValue: raw.changeType) else {
            throw .invalidField("changeType")
        }
        var number: Int?
        if let version = raw.version {
            number = try VaultListDecoder.integer(version, field: "version")
            guard number != 0 else { throw .invalidField("version") }
        }
        return SecretVersion(
            id: id,
            version: number,
            isCurrent: raw.current,
            changeType: changeType,
            changedAt: try CLIDocument.date(raw.changedAt),
            changedBy: CLIDocument.label(raw.changedBy)
        )
    }
}
