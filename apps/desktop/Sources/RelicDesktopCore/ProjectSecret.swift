import Foundation

public enum SecretScope: String, CaseIterable, Sendable {
    case client
    case server
    case shared
}

public enum SecretValueType: String, Sendable {
    case string
    case number
    case boolean
}

/// A secret's identity within its environment. The same key can exist in the root and in a folder.
public struct SecretID: Hashable, Sendable {
    /// The folder's exact name, or nil for the root.
    public let folder: String?
    public let key: String

    public init(folder: String? = nil, key: String) {
        self.folder = folder
        self.key = key
    }
}

/// Points at one secret. It stays valid when the project or the environment is renamed.
public struct SecretRef: Hashable, Sendable {
    public let environmentID: ProjectEnvironment.ID
    public let secret: SecretID

    public init(environmentID: ProjectEnvironment.ID, secret: SecretID) {
        self.environmentID = environmentID
        self.secret = secret
    }

    public init(environmentID: ProjectEnvironment.ID, folder: String? = nil, key: String) {
        self.init(environmentID: environmentID, secret: SecretID(folder: folder, key: key))
    }
}

/// What only `secrets --json --details` reports.
public struct SecretDetails: Hashable, Sendable {
    public let recordID: String
    public let valueType: SecretValueType
    public let valueChangedAt: Date
    public let updatedAt: Date
    public let updatedBy: String?
    /// The email of the person who changed the secret last. Nil on a CLI that doesn't report it,
    /// and when it wasn't a person's account.
    public let updatedByEmail: String?
    /// The secret's own policy. Nil means that it follows its environment's.
    public let rotateEveryDays: Int?

    public init(recordID: String, valueType: SecretValueType, valueChangedAt: Date, updatedAt: Date,
                updatedBy: String?, updatedByEmail: String? = nil, rotateEveryDays: Int?) {
        self.recordID = recordID
        self.valueType = valueType
        self.valueChangedAt = valueChangedAt
        self.updatedAt = updatedAt
        self.updatedBy = updatedBy
        self.updatedByEmail = updatedByEmail
        self.rotateEveryDays = rotateEveryDays
    }
}

/// Metadata of one secret in a project. Never carries its value.
public struct ProjectSecret: Identifiable, Hashable, Sendable {
    public let key: ListedName
    /// Nil for the root.
    public let folder: ListedName?
    /// Nil for a scope this app doesn't know.
    public let scope: SecretScope?
    public let details: SecretDetails?
    /// Nil until the rotation report is loaded.
    public internal(set) var rotation: SecretRotation?

    public init(key: ListedName, folder: ListedName? = nil, scope: SecretScope?,
                details: SecretDetails? = nil, rotation: SecretRotation? = nil) {
        self.key = key
        self.folder = folder
        self.scope = scope
        self.details = details
        self.rotation = rotation
    }

    public var id: SecretID { SecretID(folder: folder?.exact, key: key.exact) }
}

public struct SecretList: Equatable, Sendable {
    public let secrets: [ProjectSecret]
    /// Rows that broke a rule and were left out.
    public let omitted: Int

    public init(secrets: [ProjectSecret], omitted: Int = 0) {
        self.secrets = secrets
        self.omitted = omitted
    }
}

/// Decodes `relic secrets --json [--details]`. Only the documented metadata keys are read;
/// anything else in the payload (including value-like keys) is ignored and dropped.
public enum SecretListDecoder {
    public static let defaultMaxBytes = 4 * 1024 * 1024
    /// The backend allows 1,024 in an environment.
    public static let maxSecrets = 4_096

    private struct Raw: Decodable {
        let projectId: String
        let environment: String
        let secrets: [CLIDocument.Row<RawSecret>]
    }

    private struct RawSecret: Decodable {
        let name: String
        let scope: String
        let folder: String?
        let details: SecretDetails?

        private enum CodingKeys: String, CodingKey {
            case name, scope, folder
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            name = try container.decode(String.self, forKey: .name)
            scope = try container.decode(String.self, forKey: .scope)
            folder = try container.decodeIfPresent(String.self, forKey: .folder)
            // Incomplete details don't cost the row. It then looks like one from an older CLI.
            details = try? RawDetails(from: decoder).validated()
        }
    }

    private struct RawDetails: Decodable {
        let id: String
        let valueType: String
        let valueChangedAt: String
        let updatedAt: String
        let updatedBy: String?
        /// Read like a row, so a wrong type costs only this key.
        let updatedByEmail: CLIDocument.Row<String>?
        let rotateEveryDays: Double?

        func validated() throws(VaultListDecodingError) -> SecretDetails {
            guard VaultListDecoder.isReference(id) else { throw .invalidField("id") }
            guard let type = SecretValueType(rawValue: valueType) else { throw .invalidField("valueType") }
            var days: Int?
            if let rotateEveryDays { days = try RotationReportDecoder.interval(rotateEveryDays) }
            return SecretDetails(
                recordID: id,
                valueType: type,
                valueChangedAt: try CLIDocument.date(valueChangedAt),
                updatedAt: try CLIDocument.date(updatedAt),
                updatedBy: updatedBy.map(CLIDocument.label),
                updatedByEmail: updatedByEmail?.value.flatMap(CLIDocument.visibleLabel),
                rotateEveryDays: days
            )
        }
    }

    public static func decode(
        _ data: Data, expecting address: EnvironmentAddress, maxBytes: Int = defaultMaxBytes
    ) throws(VaultListDecodingError) -> SecretList {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.projectId == address.projectID else { throw .invalidField("projectId") }
        guard raw.environment == address.environment else { throw .invalidField("environment") }
        guard raw.secrets.count <= maxSecrets else { throw .tooManyItems }

        var omitted = 0
        var seen = Set<SecretID>()
        var secrets: [ProjectSecret] = []
        for row in raw.secrets {
            guard let entry = row.value else {
                omitted += 1
                continue
            }
            let secret = ProjectSecret(
                key: ListedName(entry.name),
                folder: entry.folder.map(ListedName.init),
                scope: SecretScope(rawValue: entry.scope),
                details: entry.details
            )
            if seen.insert(secret.id).inserted { secrets.append(secret) }
        }
        try CLIDocument.requireReadableRows(secrets.count, of: raw.secrets.count)
        return SecretList(secrets: secrets, omitted: omitted)
    }
}
