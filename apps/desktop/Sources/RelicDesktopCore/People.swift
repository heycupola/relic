import Foundation

public enum CollaboratorRole: String, Sendable {
    case viewer
    case editor
    /// An organization's admin. The CLI reports the role and can't give it.
    case admin
}

/// A person with access to a project, except its owner.
public struct Collaborator: Identifiable, Equatable, Sendable {
    /// The share's ID, which is how every command names the person.
    public let id: String
    public let email: String
    public let name: String?
    public let role: CollaboratorRole
    public let sharedAt: Date?

    public init(id: String, email: String, name: String? = nil, role: CollaboratorRole, sharedAt: Date? = nil) {
        self.id = id
        self.email = email
        self.name = name
        self.role = role
        self.sharedAt = sharedAt
    }

    /// By name, then by email. The email stands in for a missing name.
    static func isBefore(_ left: Collaborator, _ right: Collaborator) -> Bool {
        switch (left.name ?? left.email).localizedStandardCompare(right.name ?? right.email) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: (left.email, left.id) < (right.email, right.id)
        }
    }
}

public struct CollaboratorList: Equatable, Sendable {
    public var collaborators: [Collaborator]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(collaborators: [Collaborator], omitted: Int = 0) {
        self.collaborators = collaborators
        self.omitted = omitted
    }
}

/// A member of an organization who has access to a project by role and no copy of its key yet.
public struct WaitingMember: Identifiable, Equatable, Sendable {
    public var id: String { email }
    public let projectID: Project.ID
    /// Exactly as the CLI printed it, because it is sent back.
    public let email: String
    public let name: String?
    /// False while the person has no encryption keys.
    public let canApprove: Bool

    public init(projectID: Project.ID, email: String, name: String? = nil, canApprove: Bool) {
        self.projectID = projectID
        self.email = email
        self.name = name
        self.canApprove = canApprove
    }
}

/// A project whose key somebody still has who left the organization.
public struct PendingRotation: Equatable, Sendable {
    public let projectID: Project.ID
    public let removedEmail: String?
    public let requestedAt: Date

    public init(projectID: Project.ID, removedEmail: String? = nil, requestedAt: Date) {
        self.projectID = projectID
        self.removedEmail = removedEmail
        self.requestedAt = requestedAt
    }
}

public struct PlanLimits: Equatable, Sendable {
    public struct Count: Equatable, Sendable {
        public let used: Int
        public let limit: Int

        public init(used: Int, limit: Int) {
            self.used = used
            self.limit = limit
        }
    }

    public let projects: Count
    /// What the plan includes for one project. Nil when none was asked for, and for an organization's project.
    public let shares: Count?
    /// The project's active service accounts and how many it can have: 0 without a plan. Nil when no
    /// project was asked for, for a viewer, and from a CLI or server that doesn't count them.
    public let serviceAccounts: Count?
    /// Nil outside of the grace period after a plan ended.
    public let graceDaysRemaining: Int?

    public init(projects: Count, shares: Count? = nil, serviceAccounts: Count? = nil, graceDaysRemaining: Int? = nil) {
        self.projects = projects
        self.shares = shares
        self.serviceAccounts = serviceAccounts
        self.graceDaysRemaining = graceDaysRemaining
    }
}

/// Decodes `relic limits --json`.
enum PlanLimitsDecoder {
    static let maxBytes = 64 * 1024

    private struct Raw: Decodable {
        struct Projects: Decodable {
            let used: Double
            let limit: Double
        }

        struct Shares: Decodable {
            let used: Double
            let included: Double
        }

        let projects: Projects
        let shares: Shares?
        let serviceAccounts: Projects?
        let gracePeriodDaysRemaining: Double?
    }

    static func decode(_ data: Data) throws(VaultListDecodingError) -> PlanLimits {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        var shares: PlanLimits.Count?
        if let found = raw.shares { shares = try count(found.used, found.included) }
        var serviceAccounts: PlanLimits.Count?
        if let found = raw.serviceAccounts { serviceAccounts = try count(found.used, found.limit) }
        var days: Int?
        if let left = raw.gracePeriodDaysRemaining {
            days = try VaultListDecoder.integer(left, field: "gracePeriodDaysRemaining")
        }
        return PlanLimits(projects: try count(raw.projects.used, raw.projects.limit), shares: shares,
                          serviceAccounts: serviceAccounts, graceDaysRemaining: days)
    }

    private static func count(_ used: Double, _ limit: Double) throws(VaultListDecodingError) -> PlanLimits.Count {
        PlanLimits.Count(used: try VaultListDecoder.integer(used, field: "used"),
                         limit: try VaultListDecoder.integer(limit, field: "limit"))
    }
}

/// Decodes `relic member list --json`.
enum CollaboratorListDecoder {
    static let maxCollaborators = 4_096

    private struct Raw: Decodable {
        let projectId: String
        let members: [CLIDocument.Row<RawMember>]
    }

    private struct RawMember: Decodable {
        let id: String
        let email: String
        let role: String
        /// Read like rows, so that a wrong type costs only the key.
        let name: CLIDocument.Row<String>?
        let sharedAt: CLIDocument.Row<String>?
    }

    static func decode(_ data: Data, expecting projectID: String,
                       maxBytes: Int) throws(VaultListDecodingError) -> CollaboratorList {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.projectId == projectID else { throw .invalidField("projectId") }
        guard raw.members.count <= maxCollaborators else { throw .tooManyItems }
        var omitted = 0
        var seen = Set<String>()
        var collaborators: [Collaborator] = []
        for row in raw.members {
            guard let member = row.value, VaultListDecoder.isReference(member.id),
                  let email = CLIDocument.visibleLabel(member.email), let role = CollaboratorRole(rawValue: member.role)
            else {
                omitted += 1
                continue
            }
            guard seen.insert(member.id).inserted else { continue }
            collaborators.append(Collaborator(
                id: member.id, email: email, name: member.name?.value.flatMap(CLIDocument.visibleLabel), role: role,
                sharedAt: member.sharedAt?.value.flatMap { try? CLIDocument.date($0) }))
        }
        try CLIDocument.requireReadableRows(collaborators.count, of: raw.members.count)
        return CollaboratorList(collaborators: collaborators.sorted(by: Collaborator.isBefore), omitted: omitted)
    }
}

/// Decodes `relic org waiting --json`.
enum WaitingMemberDecoder {
    static let maxProjects = 2_000
    static let maxMembers = 10_000

    private struct Raw: Decodable {
        struct Organization: Decodable { let id: String }

        let organization: Organization
        let projects: [CLIDocument.Row<RawProject>]
    }

    private struct RawProject: Decodable {
        let id: String
        let members: [CLIDocument.Row<RawMember>]
    }

    private struct RawMember: Decodable {
        let email: String
        let name: CLIDocument.Row<String>?
        let canApprove: Bool
    }

    static func decode(_ data: Data, expecting organizationID: String,
                       maxBytes: Int) throws(VaultListDecodingError) -> [WaitingMember] {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.organization.id == organizationID else { throw .invalidField("organization") }
        let projects = raw.projects.compactMap(\.value).filter { VaultListDecoder.isReference($0.id) }
        try CLIDocument.requireReadableRows(projects.count, of: raw.projects.count)
        let total = projects.reduce(0) { $0 + $1.members.count }
        guard raw.projects.count <= maxProjects, total <= maxMembers else { throw .tooManyItems }

        var members: [WaitingMember] = []
        for project in projects {
            var seen = Set<String>()
            for member in project.members.compactMap(\.value) {
                // The email is shown and sent back. One that can't be shown as it is would name somebody
                // else on screen than in the command, so nobody gets a key by it.
                guard CLIDocument.visibleLabel(member.email) == member.email, seen.insert(member.email).inserted
                else { continue }
                members.append(WaitingMember(
                    projectID: project.id, email: member.email,
                    name: member.name?.value.flatMap(CLIDocument.visibleLabel), canApprove: member.canApprove))
            }
        }
        try CLIDocument.requireReadableRows(members.count, of: total)
        return members
    }
}

/// Decodes `relic org rotations --json`.
enum PendingRotationDecoder {
    static let maxRotations = 2_000

    private struct Raw: Decodable {
        let rotations: [CLIDocument.Row<RawRotation>]
    }

    private struct RawRotation: Decodable {
        let projectId: String
        let removedEmail: CLIDocument.Row<String>?
        let requestedAt: String
    }

    static func decode(_ data: Data, maxBytes: Int) throws(VaultListDecodingError) -> [PendingRotation] {
        let rows = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes).rotations
        guard rows.count <= maxRotations else { throw .tooManyItems }
        let rotations = rows.compactMap(\.value).compactMap { raw -> PendingRotation? in
            guard VaultListDecoder.isReference(raw.projectId), let date = try? CLIDocument.date(raw.requestedAt)
            else { return nil }
            return PendingRotation(projectID: raw.projectId,
                                   removedEmail: raw.removedEmail?.value.flatMap(CLIDocument.visibleLabel),
                                   requestedAt: date)
        }
        try CLIDocument.requireReadableRows(rotations.count, of: rows.count)
        return rotations
    }
}
