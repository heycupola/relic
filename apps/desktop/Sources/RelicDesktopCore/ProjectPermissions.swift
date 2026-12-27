import Foundation

/// What the person may do in a project. The backend decides; this only keeps the app from offering
/// what it would refuse.
public struct ProjectPermissions: Equatable, Sendable {
    /// Add, edit, rename an environment or a folder, set a policy, restore.
    public let canChange: Bool
    /// Delete a secret, a folder or an environment.
    public let canDelete: Bool
    /// False for an archived project.
    public let canReadValues: Bool
    public let canRename: Bool
    public let canArchive: Bool
    public let canUnarchive: Bool
    public let canMove: Bool
    public let canSetOrganizationAccess: Bool
}

/// Why nothing can be changed in a project. The first reason that applies, in this order.
public enum ReadOnlyReason: Equatable, Sendable {
    case archived
    case noPlan
    case ownerHasNoPlan
    case organizationPlanEnded
    case sharedWithYou
    case viewer
}

extension Project {
    /// Whether the person decides who else has access. An older CLI doesn't report it.
    public var manages: Bool { canManage ?? !isShared }

    public var permissions: ProjectPermissions {
        let isActive = !isArchived
        let isWritable = isActive && isRestricted != true
        return ProjectPermissions(
            canChange: canEdit && isWritable,
            // An account without a plan may still remove its data.
            canDelete: canEdit && isActive,
            canReadValues: isActive,
            canRename: manages && isWritable,
            canArchive: manages && isActive,
            canUnarchive: manages && isArchived,
            canMove: !isShared && organization == nil && isWritable,
            canSetOrganizationAccess: organization != nil && manages && isWritable
        )
    }

    public var readOnlyReason: ReadOnlyReason? {
        if isArchived { return .archived }
        // `isShared` is also set for an organization's project that somebody else created.
        if isRestricted == true {
            if organization != nil { return .organizationPlanEnded }
            return isShared ? .ownerHasNoPlan : .noPlan
        }
        if !canEdit {
            if organization != nil { return .viewer }
            return isShared ? .sharedWithYou : nil
        }
        return nil
    }
}
