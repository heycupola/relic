import RelicDesktopCore
import SwiftUI

/// The context menu of a sidebar row: what its project, environment or folder can do. A vault
/// section has none.
struct SidebarContextMenu: View {
    let environment: AppEnvironment
    let places: Set<Place>

    var body: some View {
        if places.count == 1, let place = places.first {
            // The command is about the row that was clicked, so that row is selected first.
            MenuEntries(groups(for: place).map { group in
                group.map { entry in
                    entry.after { environment.navigation.select(place) }
                }
            })
        }
    }

    private func groups(for place: Place) -> [[MenuEntry]] {
        let projects = environment.projects
        switch place {
        case .vault, .projectsFailed:
            return []
        case .project(let id):
            guard let project = projects.project(id) else { return [] }
            return ProjectCommands(environment: environment, project: project).contextMenu
        case .environment(let id):
            guard let found = projects.environment(id) else { return [] }
            return EnvironmentCommands(environment: environment, project: found.project, listed: found.environment)
                .contextMenu
        case .folder(let id, let environmentID):
            guard let found = projects.environment(environmentID),
                  let folder = found.environment.folders.first(where: { $0.id == id }) else { return [] }
            return FolderCommands(
                environment: environment, project: found.project, listed: found.environment, folder: folder
            ).contextMenu
        }
    }
}
