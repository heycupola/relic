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
}

public enum ProjectSidebar {
    /// The sections in their order. A section without projects is left out, but without any project
    /// "Projects" is there, for the button that makes the first one.
    public static func sections(of projects: [Project]) -> [ProjectSection] {
        let groups = Dictionary(grouping: projects.sorted(by: isBefore), by: kind)
        let organizations = groups.compactMap { kind, projects -> ProjectSection? in
            guard case .organization = kind else { return nil }
            return ProjectSection(kind: kind, organizationName: projects.lazy.compactMap { $0.organization?.name }.first,
                                  projects: projects)
        }.sorted(by: isBefore)
        func section(_ kind: ProjectSection.Kind, evenEmpty: Bool = false) -> [ProjectSection] {
            guard let projects = groups[kind] ?? (evenEmpty ? [] : nil) else { return [] }
            return [ProjectSection(kind: kind, organizationName: nil, projects: projects)]
        }
        return section(.personal, evenEmpty: projects.isEmpty) + organizations + section(.shared) + section(.archived)
    }

    private static func kind(of project: Project) -> ProjectSection.Kind {
        if project.isArchived { return .archived }
        if let organization = project.organization { return .organization(organization.id) }
        return project.isShared ? .shared : .personal
    }

    // The IDs keep two equal names in one order.
    private static func isBefore(_ left: Project, _ right: Project) -> Bool {
        switch left.name.display.localizedStandardCompare(right.name.display) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: left.id < right.id
        }
    }

    private static func isBefore(_ left: ProjectSection, _ right: ProjectSection) -> Bool {
        // A section without a name has this header.
        let names = [left, right].map { $0.organizationName ?? "Organization" }
        switch names[0].localizedStandardCompare(names[1]) {
        case .orderedAscending: return true
        case .orderedDescending: return false
        case .orderedSame: return (left.projects.first?.organization?.id ?? "") < (right.projects.first?.organization?.id ?? "")
        }
    }
}
