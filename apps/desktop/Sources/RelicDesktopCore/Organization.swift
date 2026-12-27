import Foundation

/// An organization that the person belongs to.
public struct Organization: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    /// The CLI's word, such as "owner", "admin" or "member".
    public let role: String?

    public init(id: String, name: String, role: String? = nil) {
        self.id = id
        self.name = name
        self.role = role
    }
}

/// A project of an organization that the person may use once somebody has given them its key. The server never
/// has the key, so until then `relic projects` doesn't list the project.
public struct WaitingProject: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let organization: ProjectOrganization

    public init(id: String, name: String, organization: ProjectOrganization) {
        self.id = id
        self.name = name
        self.organization = organization
    }
}

/// Decodes `relic org list --json`.
enum OrganizationListDecoder {
    static let maxBytes = 1024 * 1024
    static let maxOrganizations = 1_000

    private struct Raw: Decodable {
        let organizations: [CLIDocument.Row<RawOrganization>]
    }

    private struct RawOrganization: Decodable {
        let id: String
        let name: String
        let role: String?
    }

    static func decode(_ data: Data) throws(VaultListDecodingError) -> [Organization] {
        let rows = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes).organizations
        guard rows.count <= maxOrganizations else { throw .tooManyItems }
        var seen = Set<String>()
        let organizations = rows.compactMap(\.value).compactMap { raw -> Organization? in
            guard VaultListDecoder.isReference(raw.id), seen.insert(raw.id).inserted else { return nil }
            return Organization(id: raw.id, name: CLIDocument.label(raw.name),
                                role: raw.role.flatMap(CLIDocument.visibleLabel))
        }
        try CLIDocument.requireReadableRows(organizations.count, of: rows.count)
        return organizations
    }
}

/// Decodes `relic org projects --json`. Of its rows only the projects that wait are kept.
enum WaitingProjectDecoder {
    static let maxBytes = 1024 * 1024
    static let maxProjects = 2_000

    private struct Raw: Decodable {
        struct Organization: Decodable {
            let id: String
            let name: String
        }

        let organization: Organization
        let projects: [CLIDocument.Row<RawProject>]
    }

    private struct RawProject: Decodable {
        let id: String
        let name: String
        /// Nil is the CLI's `null`: no key yet.
        let role: String?

        private enum CodingKeys: String, CodingKey {
            case id, name, role
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            // A missing role says nothing, so it must not read as `null`.
            role = try container.decodeNil(forKey: .role) ? nil : container.decode(String.self, forKey: .role)
        }
    }

    static func decode(_ data: Data, expecting id: String) throws(VaultListDecodingError) -> [WaitingProject] {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard RelicCLIClient.isSameText(raw.organization.id, id) else { throw .invalidField("organization") }
        guard raw.projects.count <= maxProjects else { throw .tooManyItems }
        let organization = ProjectOrganization(id: id, name: CLIDocument.label(raw.organization.name))
        let readable = raw.projects.compactMap(\.value).filter { VaultListDecoder.isReference($0.id) }
        try CLIDocument.requireReadableRows(readable.count, of: raw.projects.count)
        var seen = Set<String>()
        return readable.filter { seen.insert($0.id).inserted && $0.role == nil }.map {
            WaitingProject(id: $0.id, name: CLIDocument.label($0.name), organization: organization)
        }
    }
}
