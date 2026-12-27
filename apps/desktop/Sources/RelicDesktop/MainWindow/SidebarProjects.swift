import RelicDesktopCore
import SwiftUI

/// The sidebar's sections of projects, or what stands for them while they load or after they failed.
struct SidebarProjectSections: View {
    let environment: AppEnvironment

    private var projects: ProjectStore { environment.projects }

    var body: some View {
        switch projects.state {
        case .idle, .loading:
            titledSection(.personal, title: "Projects") {
                SidebarSkeletonRows()
            }
        case .failed:
            titledSection(.personal, title: "Projects") {
                SidebarFailedRow()
                    .tag(Place.projectsFailed)
            }
        case .ready:
            ForEach(ProjectSidebar.sections(of: projects.projects, waiting: projects.waitingProjects)) { group in
                titledSection(group.kind, title: group.title) {
                    // An organization can have a section with nothing but projects that wait.
                    if group.kind == .personal, group.projects.isEmpty {
                        SidebarNewProjectRow(environment: environment)
                    }
                    ForEach(group.projects) { project in
                        SidebarProjectRow(environment: environment, project: project)
                    }
                    SidebarWaitingRows(projects: group.waiting)
                }
            }
            if projects.omitted > 0 {
                Section {
                    SidebarOmittedRow(count: projects.omitted)
                }
            }
        }
    }

    private func titledSection<Rows: View>(_ kind: ProjectSection.Kind, title: String,
                                           @ViewBuilder rows: () -> Rows) -> some View {
        let navigation = environment.navigation
        return Section(isExpanded: Binding(
            get: { navigation.isExpanded(.projects(kind)) },
            set: { navigation.setExpanded($0, .projects(kind)) }
        )) {
            rows()
        } header: {
            Text(verbatim: title)
        }
    }
}

extension ProjectSection {
    /// The section's header in the sidebar, and wherever else projects are listed in its sections.
    var title: String {
        switch kind {
        case .personal: "Projects"
        case .organization: organizationName ?? "Organization"
        case .shared: "Shared with Me"
        case .archived: "Archived"
        }
    }
}

/// A project with its environments under it. Nothing inside an archived project can be listed,
/// and a project whose environments didn't load has none to show.
private struct SidebarProjectRow: View {
    let environment: AppEnvironment
    let project: Project

    var body: some View {
        let place = Place.project(project.id)
        let environments = project.listedEnvironments
        if environments.isEmpty {
            label.tag(place)
        } else {
            DisclosureGroup(isExpanded: environment.navigation.openBinding(place)) {
                ForEach(environments) { listed in
                    SidebarEnvironmentRow(environment: environment, listed: listed)
                }
            } label: {
                label.tag(place)
            }
            .tag(place)
        }
    }

    private var label: some View {
        SidebarPlaceRow(title: project.name.display, symbol: "shippingbox", kind: "project", accessory: accessory)
    }

    private var accessory: SidebarPlaceRow.Accessory {
        switch environment.actions.busy {
        case .archiving(project.id), .unarchiving(project.id): .working
        default: project.loadError.map(SidebarPlaceRow.Accessory.failed) ?? .nothing
        }
    }
}

private struct SidebarEnvironmentRow: View {
    let environment: AppEnvironment
    let listed: ProjectEnvironment

    var body: some View {
        let place = Place.environment(listed.id)
        if listed.folders.isEmpty {
            label.tag(place)
        } else {
            DisclosureGroup(isExpanded: environment.navigation.openBinding(place)) {
                ForEach(listed.folders) { folder in
                    SidebarPlaceRow(
                        title: folder.name.display, symbol: "folder", kind: "folder",
                        accessory: environment.actions.busy == .deletingFolder(folder.id) ? .working : .nothing
                    )
                    .tag(Place.folder(folder.id, in: listed.id))
                }
            } label: {
                label.tag(place)
            }
            .tag(place)
        }
    }

    private var label: some View {
        SidebarPlaceRow(title: listed.name.display, symbol: "server.rack", kind: "environment", accessory: accessory)
    }

    private var accessory: SidebarPlaceRow.Accessory {
        if environment.actions.busy == .deletingEnvironment(listed.id) { return .working }
        return listed.isProtected == true ? .protected : .nothing
    }
}

extension NavigationModel {
    /// For the `DisclosureGroup` of a project's or an environment's row.
    func openBinding(_ row: Place) -> Binding<Bool> {
        Binding(
            get: { self.isOpen(row) },
            set: { self.setOpen($0, row) }
        )
    }
}
