import Foundation

/// One of the sidebar's sections of projects.
public struct ProjectSection: Identifiable, Equatable, Sendable {
    public enum Kind: Hashable, Sendable {
        case personal
        case organization(String)
        case shared
        case archived
    }

    public var id: Kind { kind }
    public let kind: Kind
    /// Only for `.organization`. Nil when the CLI gave none.
    public let organizationName: String?
    /// By name.
    public let projects: [Project]
    /// Only for `.organization`: its projects that the person has no key for yet, by name.
    public let waiting: [WaitingProject]
}

public enum ProjectSidebar {
    /// The sections in their order. A section with nothing to list is left out, but without any project
    /// "Projects" is there, for the button that makes the first one.
    public static func sections(of projects: [Project], waiting: [WaitingProject] = []) -> [ProjectSection] {
        let groups = Dictionary(grouping: projects.sorted(by: isBefore), by: kind)
        let waitingGroups = Dictionary(grouping: waiting.sorted(by: isBefore)) { $0.organization.id }
        let listed = groups.keys.compactMap(organizationID)
        let organizations = Set(listed).union(waitingGroups.keys).map { id in
            let kind = ProjectSection.Kind.organization(id)
            let projects = groups[kind] ?? [], waiting = waitingGroups[id] ?? []
            let names = projects.lazy.map(\.organization?.name) + waiting.lazy.map(\.organization.name)
            return ProjectSection(kind: kind, organizationName: names.compactMap { $0 }.first,
                                  projects: projects, waiting: waiting)
        }.sorted(by: isBefore)
        func section(_ kind: ProjectSection.Kind, evenEmpty: Bool = false) -> [ProjectSection] {
            guard let projects = groups[kind] ?? (evenEmpty ? [] : nil) else { return [] }
            return [ProjectSection(kind: kind, organizationName: nil, projects: projects, waiting: [])]
        }
        return section(.personal, evenEmpty: projects.isEmpty) + organizations + section(.shared) + section(.archived)
    }

    private static func kind(of project: Project) -> ProjectSection.Kind {
        if project.isArchived { return .archived }
        if let organization = project.organization { return .organization(organization.id) }
        return project.isShared ? .shared : .personal
    }

    private static func organizationID(of kind: ProjectSection.Kind) -> String? {
        if case .organization(let id) = kind { id } else { nil }
    }

    // The IDs keep two equal names in one order.
    private static func isBefore(_ left: Project, _ right: Project) -> Bool {
        isBefore((left.name.display, left.id), (right.name.display, right.id))
    }

    private static func isBefore(_ left: WaitingProject, _ right: WaitingProject) -> Bool {
        isBefore((left.name, left.id), (right.name, right.id))
    }

    private static func isBefore(_ left: ProjectSection, _ right: ProjectSection) -> Bool {
        // A section without a name has this header.
        let keys = [left, right].map { ($0.organizationName ?? "Organization", organizationID(of: $0.kind) ?? "") }
        return isBefore(keys[0], keys[1])
    }

    private static func isBefore(_ left: (name: String, id: String), _ right: (name: String, id: String)) -> Bool {
        switch left.name.localizedStandardCompare(right.name) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: left.id < right.id
        }
    }
}
