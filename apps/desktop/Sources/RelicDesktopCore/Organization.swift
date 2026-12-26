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
