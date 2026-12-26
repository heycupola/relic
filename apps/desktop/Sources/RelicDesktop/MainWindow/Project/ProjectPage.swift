import RelicDesktopCore
import SwiftUI

/// The detail column while a project's row is selected in the sidebar: the part that is selected
/// in the project's own list.
struct ProjectPage: View {
    let environment: AppEnvironment
    let project: Project
    let now: Date

    var body: some View {
        switch environment.navigation.selectedPart(of: project) {
        case .general:
            ProjectGeneralView(environment: environment, project: project, now: now)
                // Another project starts at the top, not where the last one was scrolled to.
                .id(project.id)
        case .collaborators:
            CollaboratorsPage(environment: environment, project: project, now: now)
                .id(project.id)
        case .serviceAccounts:
            ServiceAccountsPage(environment: environment, project: project, now: now)
                .id(project.id)
        case .environment(let id):
            if let listed = project.listedEnvironments.first(where: { $0.id == id }) {
                EnvironmentPageView(environment: environment, project: project, listed: listed, now: now)
                    .id(id)
            }
        }
    }
}
