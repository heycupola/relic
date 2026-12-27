import Foundation

/// What members of an organization may do in one of its projects.
public enum OrganizationAccess: String, CaseIterable, Codable, Sendable {
    case none
    case viewer
    case editor
}

public struct ProjectFolder: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: ListedName

    public init(id: String, name: ListedName) {
        self.id = id
        self.name = name
    }
}

public struct ProjectEnvironment: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: ListedName
    public let color: String?
    public let folders: [ProjectFolder]
    /// Nil when the CLI doesn't report protection.
    public let isProtected: Bool?
    /// The environment's own rotation policy. Also nil when the CLI doesn't report it.
    public let rotateEveryDays: Int?

    public init(id: String, name: ListedName, color: String? = nil, folders: [ProjectFolder] = [],
                isProtected: Bool? = nil, rotateEveryDays: Int? = nil) {
        self.id = id
        self.name = name
        self.color = color
        self.folders = folders
        self.isProtected = isProtected
        self.rotateEveryDays = rotateEveryDays
    }
}

public struct ProjectOrganization: Hashable, Sendable {
    public let id: String
    public let name: String?

    public init(id: String, name: String?) {
        self.id = id
        self.name = name
    }
}

/// A project with its environments and folders. Never carries a secret or its name.
public struct Project: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: ListedName
    /// Someone else's project, shared with this user.
    public let isShared: Bool
    public let isArchived: Bool
    public let canEdit: Bool
    public let organization: ProjectOrganization?
    public let environments: [ProjectEnvironment]
    /// These four are nil when the CLI doesn't report them. An older CLI prints a project whose
    /// environments failed to load as one without environments.
    public let canManage: Bool?
    public let isRestricted: Bool?
    public let organizationAccess: OrganizationAccess?
    public let loadError: String?

    public init(id: String, name: ListedName, isShared: Bool = false, isArchived: Bool = false, canEdit: Bool = true,
                organization: ProjectOrganization? = nil, environments: [ProjectEnvironment] = [],
                canManage: Bool? = nil, isRestricted: Bool? = nil,
                organizationAccess: OrganizationAccess? = nil, loadError: String? = nil) {
        self.id = id
        self.name = name
        self.isShared = isShared
        self.isArchived = isArchived
        self.canEdit = canEdit
        self.organization = organization
        self.environments = environments
        self.canManage = canManage
        self.isRestricted = isRestricted
        self.organizationAccess = organizationAccess
        self.loadError = loadError
    }
}

public struct ProjectTree: Equatable, Sendable {
    public let projects: [Project]
    /// Projects, environments and folders that broke a rule and were left out.
    public let omitted: Int
    /// Projects that the person has no key for yet. `relic projects` doesn't list them.
    public let waiting: [WaitingProject]

    public init(projects: [Project], omitted: Int = 0, waiting: [WaitingProject] = []) {
        self.projects = projects
        self.omitted = omitted
        self.waiting = waiting
    }
}

/// Decodes `relic projects --json`. Only the documented keys are read.
public enum ProjectTreeDecoder {
    public static let defaultMaxBytes = 8 * 1024 * 1024
    public static let maxProjects = 2_000
    /// The backend allows 32.
    public static let maxEnvironments = 64
    public static let maxFolders = 1_024

    private struct Raw: Decodable {
        struct Organization: Decodable {
            let id: String
            let name: String?
        }

        let id: String
        let name: String
        let isShared: Bool
        let isArchived: Bool
        let organization: Organization?
        let canEdit: Bool
        let environments: [CLIDocument.Row<RawEnvironment>]
        let canManage: Bool?
        let isRestricted: Bool?
        let organizationAccess: String?
        let loadError: String?
    }

    private struct RawEnvironment: Decodable {
        let id: String
        let name: String
        let color: String?
        let folders: [CLIDocument.Row<RawFolder>]
        let isProtected: Bool?
        let rotateEveryDays: Double?
    }

    private struct RawFolder: Decodable {
        let id: String
        let name: String
    }

    public static func decode(_ data: Data, maxBytes: Int = defaultMaxBytes) throws(VaultListDecodingError) -> ProjectTree {
        let rows = try CLIDocument.decode([CLIDocument.Row<Raw>].self, from: data, maxBytes: maxBytes)
        guard rows.count <= maxProjects else { throw .tooManyItems }

        var omitted = 0
        var seen = Set<String>()
        var projects: [Project] = []
        for row in rows {
            guard let raw = row.value, VaultListDecoder.isReference(raw.id),
                  raw.organization.map({ VaultListDecoder.isReference($0.id) }) ?? true
            else {
                omitted += 1
                continue
            }
            guard seen.insert(raw.id).inserted else { continue }
            projects.append(Project(
                id: raw.id,
                name: ListedName(raw.name),
                isShared: raw.isShared,
                isArchived: raw.isArchived,
                canEdit: raw.canEdit,
                organization: raw.organization.map {
                    ProjectOrganization(id: $0.id, name: $0.name.map(CLIDocument.label))
                },
                environments: try environments(raw.environments, seen: &seen, omitted: &omitted),
                canManage: raw.canManage,
                isRestricted: raw.isRestricted,
                organizationAccess: raw.organizationAccess.flatMap(OrganizationAccess.init),
                loadError: raw.loadError.map { OutputSanitizer.summary(Data($0.utf8)) ?? "Unknown error" }
            ))
        }
        try CLIDocument.requireReadableRows(projects.count, of: rows.count)
        return ProjectTree(projects: projects, omitted: omitted)
    }

    private static func environments(
        _ rows: [CLIDocument.Row<RawEnvironment>], seen: inout Set<String>, omitted: inout Int
    ) throws(VaultListDecodingError) -> [ProjectEnvironment] {
        guard rows.count <= maxEnvironments else { throw .tooManyItems }
        var environments: [ProjectEnvironment] = []
        for row in rows {
            guard let raw = row.value, VaultListDecoder.isReference(raw.id) else {
                omitted += 1
                continue
            }
            guard raw.folders.count <= maxFolders else { throw .tooManyItems }
            guard seen.insert(raw.id).inserted else { continue }
            var folders: [ProjectFolder] = []
            for folderRow in raw.folders {
                guard let folder = folderRow.value, VaultListDecoder.isReference(folder.id) else {
                    omitted += 1
                    continue
                }
                guard seen.insert(folder.id).inserted else { continue }
                folders.append(ProjectFolder(id: folder.id, name: ListedName(folder.name)))
            }
            environments.append(ProjectEnvironment(
                id: raw.id,
                name: ListedName(raw.name),
                color: raw.color.map(CLIDocument.label),
                folders: folders,
                isProtected: raw.isProtected,
                rotateEveryDays: raw.rotateEveryDays.flatMap { try? RotationReportDecoder.interval($0) }
            ))
        }
        return environments
    }
}
