import Foundation

/// Why an action can't be used. Neither case says what was in it.
public enum ConsentActionError: Error, Equatable, Sendable {
    /// Another kind of action than the ones this app knows.
    case unknownKind
    /// Not an action, or a known kind with a missing, unknown or wrong field.
    case invalid
}

/// One action of the CLI that needs a person, with everything that the person agrees to. The CLI builds
/// it from the current state, once for the review and once when it asks for the consent.
///
/// The text in it is as the server holds it. Make it safe with `VaultListDecoder.displaySafe` or
/// `ApprovalDisplay.quote` before it is shown.
public enum ConsentAction: Sendable {
    case vaultReveal(VaultReveal)
    case accessApprove(AccessApprove)
    case environmentShare(EnvironmentShare)
    case environmentRefresh(EnvironmentShare)
    case vaultLink(VaultLink)
    case memberAdd(MemberAdd)
    case accessUnprotect(AccessUnprotect)
    case accessOverride(AccessOverride)
    case orgApprove(OrgApprove)
    case recoveryCreate(RecoveryCreate)
    case recoveryRemove(RecoveryRemove)
    case passwordReset(PasswordReset)
    case deviceApprove(DeviceApprove)

    enum Kind: String, CaseIterable {
        case vaultReveal = "vault.reveal"
        case accessApprove = "access.approve"
        case environmentShare = "env.share"
        case environmentRefresh = "env.refresh"
        case vaultLink = "vault.link"
        case memberAdd = "member.add"
        case accessUnprotect = "access.unprotect"
        case accessOverride = "access.override"
        case orgApprove = "org.approve"
        case recoveryCreate = "recovery.create"
        case recoveryRemove = "recovery.remove"
        case passwordReset = "password.reset"
        case deviceApprove = "device-approve"
    }

    public struct VaultReveal: Codable, Sendable {
        public let itemId: String
        public let field: String
        public let revision: Int

        enum CodingKeys: String, CodingKey, CaseIterable { case itemId, field, revision }

        public init(itemId: String, field: String, revision: Int) {
            self.itemId = itemId
            self.field = field
            self.revision = revision
        }
    }

    public struct AccessApprove: Codable, Sendable {
        public enum RequestKind: String, Codable, Sendable {
            /// From somebody outside of the project, who gets the values and never the project key.
            case secrets
            case protectedRead = "protected_read"
        }

        public let requestId: String
        public let requestKind: RequestKind
        public let projectId: String
        public let projectName: String
        public let requesterId: String
        public let requesterEmail: String
        public let requesterName: String?
        public let recipientKeyFingerprint: String
        public let environmentId: String
        public let environment: String
        public let folderId: String?
        public let folder: String?
        /// As the requester typed it, where `environment` is the project's own name.
        public let requestedEnvironment: String
        public let requestedFolder: String?
        public let keys: [String]
        public let allKeys: Bool
        public let durationMs: Int
        public let reason: String?
        public let projectKeyVersion: Int
        /// The account that approves. Nil from CLI 0.17.0, which doesn't say and doesn't check it.
        public let approverId: String?

        enum CodingKeys: String, CodingKey, CaseIterable {
            case requestId, requestKind, projectId, projectName, requesterId, requesterEmail, requesterName
            case recipientKeyFingerprint, environmentId, environment, folderId, folder, requestedEnvironment
            case requestedFolder, keys, allKeys, durationMs, reason, projectKeyVersion, approverId
        }
    }

    public struct EnvironmentShare: Codable, Sendable {
        public struct Entry: Codable, Sendable {
            public let folder: String?
            public let key: String

            enum CodingKeys: String, CodingKey, CaseIterable { case folder, key }

            public init(from decoder: any Decoder) throws {
                try ConsentAction.requireFields(CodingKeys.self, in: decoder)
                let container = try decoder.container(keyedBy: CodingKeys.self)
                folder = try container.decode(String?.self, forKey: .folder)
                key = try container.decode(String.self, forKey: .key)
            }
        }

        /// Nil for a new share.
        public let shareId: String?
        public let projectId: String
        public let projectName: String
        public let environmentId: String
        public let environment: String
        public let ownerId: String
        public let ownerEmail: String
        public let recipientId: String
        public let recipientEmail: String
        public let recipientFingerprint: String
        public let revision: Int
        public let sourceDigest: String
        public let entries: [Entry]

        enum CodingKeys: String, CodingKey, CaseIterable {
            case shareId, projectId, projectName, environmentId, environment, ownerId, ownerEmail, recipientId
            case recipientEmail, recipientFingerprint, revision, sourceDigest, entries
        }
    }

    public struct VaultLink: Codable, Sendable {
        public let itemId: String
        public let revision: Int
        public let field: String
        /// The environment variable, `as` in the CLI.
        public let variable: String
        public let projectId: String
        public let projectName: String
        public let environmentId: String
        public let environment: String
        public let profile: String?
        /// As it was typed. Not the stored name.
        public let folder: String?
        public let override: Bool

        enum CodingKeys: String, CodingKey, CaseIterable {
            case itemId, revision, field
            case variable = "as"
            case projectId, projectName, environmentId, environment, profile, folder, override
        }
    }

    public struct MemberAdd: Codable, Sendable {
        public enum Role: String, Codable, Sendable {
            case viewer
            case editor
        }

        public let projectId: String
        public let projectName: String
        public let email: String
        public let role: Role
        /// What every member of the project's organization has in it, whatever the role says. Nil for a
        /// project of the person's own.
        public let organizationAccess: OrganizationAccess?
        public let recipientKeyFingerprint: String

        enum CodingKeys: String, CodingKey, CaseIterable {
            case projectId, projectName, email, role, organizationAccess, recipientKeyFingerprint
        }
    }

    public struct AccessUnprotect: Codable, Sendable {
        public let projectId: String
        public let projectName: String
        public let environmentId: String
        public let environment: String

        enum CodingKeys: String, CodingKey, CaseIterable { case projectId, projectName, environmentId, environment }
    }

    public struct AccessOverride: Codable, Sendable {
        public let projectId: String
        public let projectName: String
        public let environmentId: String
        public let environment: String
        /// Nil for the root, and then `folder` is nil too.
        public let folderId: String?
        /// The stored name.
        public let folder: String?
        /// Empty with `allKeys`.
        public let keys: [String]
        public let allKeys: Bool
        public let durationMs: Int
        public let reason: String

        enum CodingKeys: String, CodingKey, CaseIterable {
            case projectId, projectName, environmentId, environment, folderId, folder, keys, allKeys, durationMs
            case reason
        }
    }

    /// Members of an organization who wait for the key of a project get it.
    public struct OrgApprove: Codable, Sendable {
        public struct Project: Codable, Sendable {
            public let projectId: String
            public let projectName: String
            public let keyVersion: Int
            public let members: [Member]

            enum CodingKeys: String, CodingKey, CaseIterable { case projectId, projectName, keyVersion, members }

            public init(from decoder: any Decoder) throws {
                try ConsentAction.requireFields(CodingKeys.self, in: decoder)
                let container = try decoder.container(keyedBy: CodingKeys.self)
                projectId = try container.decode(String.self, forKey: .projectId)
                projectName = try container.decode(String.self, forKey: .projectName)
                keyVersion = try container.decode(Int.self, forKey: .keyVersion)
                members = try container.decode([Member].self, forKey: .members)
            }
        }

        public struct Member: Codable, Sendable {
            public let userId: String
            public let email: String
            public let name: String
            /// Of the public key that the project key is encrypted for.
            public let keyFingerprint: String

            enum CodingKeys: String, CodingKey, CaseIterable { case userId, email, name, keyFingerprint }

            public init(from decoder: any Decoder) throws {
                try ConsentAction.requireFields(CodingKeys.self, in: decoder)
                let container = try decoder.container(keyedBy: CodingKeys.self)
                userId = try container.decode(String.self, forKey: .userId)
                email = try container.decode(String.self, forKey: .email)
                name = try container.decode(String.self, forKey: .name)
                keyFingerprint = try container.decode(String.self, forKey: .keyFingerprint)
            }
        }

        public let organizationId: String
        public let organizationName: String
        /// Empty when nobody can get a key now.
        public let projects: [Project]

        enum CodingKeys: String, CodingKey, CaseIterable { case organizationId, organizationName, projects }
    }

    /// The new code opens the account from then on, and the one before it doesn't any more.
    public struct RecoveryCreate: Codable, Sendable {
        public let accountId: String
        public let email: String
        /// Of the account's own key, which the code opens.
        public let keyFingerprint: String
        /// In milliseconds. Nil when the account has no code yet.
        public let replacesCreatedAt: Int?

        enum CodingKeys: String, CodingKey, CaseIterable { case accountId, email, keyFingerprint, replacesCreatedAt }
    }

    public struct RecoveryRemove: Codable, Sendable {
        public let accountId: String
        public let email: String
        /// In milliseconds.
        public let createdAt: Int
        /// How many passkeys still open the account afterwards.
        public let passkeys: Int

        enum CodingKeys: String, CodingKey, CaseIterable { case accountId, email, createdAt, passkeys }
    }

    /// A new master password without the old one. The password itself isn't in it.
    public struct PasswordReset: Codable, Sendable {
        public let accountId: String
        public let email: String
        public let keyFingerprint: String

        enum CodingKeys: String, CodingKey, CaseIterable { case accountId, email, keyFingerprint }
    }

    /// Another device gets the account's key, and with it every secret.
    public struct DeviceApprove: Codable, Sendable {
        public let accountId: String
        public let email: String
        public let requestId: String
        /// What the other device calls itself. No proof of whose it is.
        public let deviceName: String
        /// Computed by the CLI from the key that the device asked with.
        public let code: String

        enum CodingKeys: String, CodingKey, CaseIterable { case accountId, email, requestId, deviceName, code }
    }
}

// MARK: Decoding

extension ConsentAction {
    /// Decodes the text of a consent message.
    public init(text: String) throws(ConsentActionError) {
        self = try Self.decode(Data(text.utf8), Self.self)
    }

    /// Decodes `{"action":{…}}`, which the CLI prints with `--review --json`. It may print more beside it.
    public init(review document: Data) throws(ConsentActionError) {
        self = try Self.decode(document, Review.self).action
    }

    private struct Review: Decodable {
        let action: ConsentAction
    }

    private static func decode<Document: Decodable>(_ data: Data,
                                                    _ type: Document.Type) throws(ConsentActionError) -> Document {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch let error as ConsentActionError {
            throw error
        } catch {
            throw .invalid
        }
    }

    private struct FieldName: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    /// A missing field would read as null, and an unknown one would be skipped. Both could hide a
    /// difference from what the person saw. `mayLack` names what an older CLI leaves out: when it is
    /// there it must have a value.
    fileprivate static func requireFields<Keys: CodingKey & CaseIterable>(
        _ keys: Keys.Type, and more: String? = nil, mayLack: Set<String> = [], in decoder: any Decoder
    ) throws {
        let container = try decoder.container(keyedBy: FieldName.self)
        let found = Set(container.allKeys.map(\.stringValue))
        let all = Set(Keys.allCases.map(\.stringValue) + [more].compactMap { $0 })
        guard found.isSubset(of: all), found.isSuperset(of: all.subtracting(mayLack)) else {
            throw ConsentActionError.invalid
        }
        for name in mayLack.intersection(found) {
            if try container.decodeNil(forKey: FieldName(stringValue: name)) { throw ConsentActionError.invalid }
        }
    }
}

extension ConsentAction: Codable {
    private static let kindField = "kind"

    public init(from decoder: any Decoder) throws {
        let name = try decoder.container(keyedBy: FieldName.self)
            .decode(String.self, forKey: FieldName(stringValue: Self.kindField))
        guard let kind = Kind(rawValue: name) else { throw ConsentActionError.unknownKind }

        func fields<Fields: Decodable, Keys: CodingKey & CaseIterable>(
            _ keys: Keys.Type, mayLack: Set<String> = []
        ) throws -> Fields {
            try Self.requireFields(keys, and: Self.kindField, mayLack: mayLack, in: decoder)
            return try Fields(from: decoder)
        }
        switch kind {
        case .vaultReveal: self = .vaultReveal(try fields(VaultReveal.CodingKeys.self))
        case .accessApprove:
            self = .accessApprove(try fields(AccessApprove.CodingKeys.self,
                                             mayLack: [AccessApprove.CodingKeys.approverId.stringValue]))
        case .environmentShare, .environmentRefresh:
            let share: EnvironmentShare = try fields(EnvironmentShare.CodingKeys.self)
            // Only a share that exists can be refreshed.
            guard (share.shareId == nil) == (kind == .environmentShare) else { throw ConsentActionError.invalid }
            self = kind == .environmentShare ? .environmentShare(share) : .environmentRefresh(share)
        case .vaultLink: self = .vaultLink(try fields(VaultLink.CodingKeys.self))
        case .memberAdd: self = .memberAdd(try fields(MemberAdd.CodingKeys.self))
        case .accessUnprotect: self = .accessUnprotect(try fields(AccessUnprotect.CodingKeys.self))
        case .accessOverride:
            let override: AccessOverride = try fields(AccessOverride.CodingKeys.self)
            // A folder has both, the root has neither.
            guard (override.folderId == nil) == (override.folder == nil) else { throw ConsentActionError.invalid }
            self = .accessOverride(override)
        case .orgApprove: self = .orgApprove(try fields(OrgApprove.CodingKeys.self))
        case .recoveryCreate: self = .recoveryCreate(try fields(RecoveryCreate.CodingKeys.self))
        case .recoveryRemove: self = .recoveryRemove(try fields(RecoveryRemove.CodingKeys.self))
        case .passwordReset: self = .passwordReset(try fields(PasswordReset.CodingKeys.self))
        case .deviceApprove: self = .deviceApprove(try fields(DeviceApprove.CodingKeys.self))
        }
    }

    /// For comparing two actions. It leaves out what is null, so it isn't the CLI's text and can't be decoded
    /// again.
    public func encode(to encoder: any Encoder) throws {
        let (kind, fields): (Kind, any Encodable) = switch self {
        case .vaultReveal(let fields): (.vaultReveal, fields)
        case .accessApprove(let fields): (.accessApprove, fields)
        case .environmentShare(let fields): (.environmentShare, fields)
        case .environmentRefresh(let fields): (.environmentRefresh, fields)
        case .vaultLink(let fields): (.vaultLink, fields)
        case .memberAdd(let fields): (.memberAdd, fields)
        case .accessUnprotect(let fields): (.accessUnprotect, fields)
        case .accessOverride(let fields): (.accessOverride, fields)
        case .orgApprove(let fields): (.orgApprove, fields)
        case .recoveryCreate(let fields): (.recoveryCreate, fields)
        case .recoveryRemove(let fields): (.recoveryRemove, fields)
        case .passwordReset(let fields): (.passwordReset, fields)
        case .deviceApprove(let fields): (.deviceApprove, fields)
        }
        var container = encoder.container(keyedBy: FieldName.self)
        try container.encode(kind.rawValue, forKey: FieldName(stringValue: Self.kindField))
        try fields.encode(to: encoder)
    }
}

extension ConsentAction: Equatable {
    /// Compares the bytes of every field. Swift's `==` for strings calls two spellings of "é" equal, and
    /// for an approval they are two names.
    public static func == (left: ConsentAction, right: ConsentAction) -> Bool {
        guard let left = left.comparable, let right = right.comparable else { return false }
        return left == right
    }

    private var comparable: Data? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try? encoder.encode(self)
    }
}
