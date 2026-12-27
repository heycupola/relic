import Foundation

/// A project environment that receives one field of a vault item as an environment variable.
public struct VaultLink: Hashable, Sendable, Identifiable {
    public let projectId: String
    public let environmentId: String
    // What people may see of the three names. `place` has the exact ones, which go back to the CLI.
    public var environment: String { place.environment.display }
    public var profile: String? { place.profile?.display }
    public var folder: String? { place.folder?.display }
    /// The environment variable name (`as` in the CLI's JSON).
    public let variable: String
    /// The name of the linked field, never its value.
    public let field: String
    /// True when the link may replace a project secret of the same name (`override` in the JSON).
    public let overridesExisting: Bool

    struct Place: Hashable, Sendable {
        let environment: ListedName
        let profile: ListedName?
        let folder: ListedName?
    }

    let place: Place

    public var id: VaultLink { self }

    /// Links go to the environments that a person's own development runs use, and to no other. The CLI's
    /// rule, without regard to case. A preview takes its secrets from the same ones.
    public static func accepts(environmentNamed name: String) -> Bool {
        ["dev", "development", "local"].contains(name.lowercased())
    }

    public init(projectId: String, environmentId: String, environment: String, profile: String? = nil,
                folder: String? = nil, variable: String, field: String, overridesExisting: Bool = false) {
        self.projectId = projectId
        self.environmentId = environmentId
        self.place = Place(environment: ListedName(environment), profile: profile.map(ListedName.init),
                           folder: folder.map(ListedName.init))
        self.variable = variable
        self.field = field
        self.overridesExisting = overridesExisting
    }
}

/// Field names and links of one vault item. Never carries a field value.
public struct VaultItemDetail: Identifiable, Hashable, Sendable {
    public let id: String
    public let revision: Int
    public let fields: [String]
    public let links: [VaultLink]

    public init(id: String, revision: Int, fields: [String], links: [VaultLink]) {
        self.id = id
        self.revision = revision
        self.fields = fields
        self.links = links
    }
}

/// One field of a vault item as its detail shows it. Compare `itemID` and `field` to find the field on
/// screen: after the item changed, the new detail has another revision than a failed request.
public struct VaultFieldRef: Hashable, Sendable {
    public let itemID: VaultItem.ID
    public let field: String
    public let revision: Int

    public init(itemID: VaultItem.ID, field: String, revision: Int) {
        self.itemID = itemID
        self.field = field
        self.revision = revision
    }
}

/// Decodes `relic vault show <id> --json`. Only the documented metadata keys are read;
/// anything else in the payload (including value-like keys) is ignored and dropped.
public enum VaultDetailDecoder {
    public static let defaultMaxBytes = 256 * 1024
    public static let maxFields = 64
    public static let maxLinks = 1_000
    /// The CLI's limit for environment, profile, folder and variable names.
    static let maxNameLength = 128

    private struct Raw: Decodable {
        let id: String
        let revision: Double
        let fields: [String]
        let links: [RawLink]
    }

    private struct RawLink: Decodable {
        let projectId: String
        let environmentId: String
        let environment: String
        let profile: String?
        let folder: String?
        let variable: String
        let field: String
        let overridesExisting: Bool

        private enum CodingKeys: String, CodingKey {
            case projectId
            case environmentId
            case environment
            case profile
            case folder
            case variable = "as"
            case field
            case overridesExisting = "override"
        }
    }

    public static func decode(
        _ data: Data,
        expecting id: String,
        maxBytes: Int = defaultMaxBytes
    ) throws(VaultListDecodingError) -> VaultItemDetail {
        guard data.count <= maxBytes else { throw .tooLarge }
        let raw: Raw
        do {
            raw = try JSONDecoder().decode(Raw.self, from: data)
        } catch {
            throw .malformed
        }
        guard raw.id == id, VaultListDecoder.isReference(raw.id) else { throw .invalidField("id") }
        let revision = try VaultListDecoder.integer(raw.revision, field: "revision")
        guard raw.fields.count <= maxFields, raw.links.count <= maxLinks else { throw .tooManyItems }

        var fields: [String] = []
        for field in raw.fields {
            guard isFieldName(field) else { throw .invalidField("fields") }
            if !fields.contains(field) { fields.append(field) }
        }

        var seen = Set<VaultLink>()
        var links: [VaultLink] = []
        for rawLink in raw.links {
            let link = try validated(rawLink)
            if seen.insert(link).inserted { links.append(link) }
        }
        return VaultItemDetail(id: raw.id, revision: revision, fields: fields, links: links)
    }

    private static func validated(_ raw: RawLink) throws(VaultListDecodingError) -> VaultLink {
        guard VaultListDecoder.isReference(raw.projectId) else { throw .invalidField("projectId") }
        guard VaultListDecoder.isReference(raw.environmentId) else { throw .invalidField("environmentId") }
        guard isFieldName(raw.field) else { throw .invalidField("field") }
        guard isOutputKey(raw.variable) else { throw .invalidField("as") }

        let environment = try placeName(raw.environment, field: "environment")
        var profile: String?
        if let name = raw.profile { profile = try placeName(name, field: "profile") }
        var folder: String?
        if let name = raw.folder { folder = try placeName(name, field: "folder") }
        guard profile == nil || folder == nil else { throw .invalidField("folder") }

        return VaultLink(
            projectId: raw.projectId,
            environmentId: raw.environmentId,
            environment: environment,
            profile: profile,
            folder: folder,
            variable: raw.variable,
            field: raw.field,
            overridesExisting: raw.overridesExisting
        )
    }

    /// Mirrors the CLI's `parseOptionalName`. `VaultLink` neutralizes what could spoof the text.
    private static func placeName(_ name: String, field: String) throws(VaultListDecodingError) -> String {
        guard name.utf16.count <= maxNameLength,
              !name.utf8.contains(where: { $0 < 0x20 || $0 == 0x7F || $0 == 0x2F })
        else { throw .invalidField(field) }
        // An empty or invisible name would otherwise show as "Untitled".
        guard name.unicodeScalars.contains(where: { scalar in
            !VaultListDecoder.isUnsafeScalar(scalar) && !scalar.properties.isWhitespace
        }) else { throw .invalidField(field) }
        return name
    }

    /// Mirrors the CLI's field name format: `^[a-z][a-z0-9_]{0,31}$`.
    static func isFieldName(_ name: String) -> Bool {
        guard let first = name.utf8.first, isLowercase(first), name.utf8.count <= 32 else { return false }
        return name.utf8.allSatisfy { isLowercase($0) || isDigit($0) || $0 == 0x5F }
    }

    /// The CLI's environment variable name format. The CLI and the backend decide which names
    /// a link may set, so a name they accept is shown as it is.
    static func isOutputKey(_ name: String) -> Bool {
        guard let first = name.utf8.first, !isDigit(first), name.utf8.count <= maxNameLength else { return false }
        return name.utf8.allSatisfy { isLowercase($0) || isUppercase($0) || isDigit($0) || $0 == 0x5F }
    }

    private static func isLowercase(_ byte: UInt8) -> Bool { byte >= 0x61 && byte <= 0x7A }
    private static func isUppercase(_ byte: UInt8) -> Bool { byte >= 0x41 && byte <= 0x5A }
    private static func isDigit(_ byte: UInt8) -> Bool { byte >= 0x30 && byte <= 0x39 }
}
