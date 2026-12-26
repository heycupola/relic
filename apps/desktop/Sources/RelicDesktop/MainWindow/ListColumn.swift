import RelicDesktopCore
import SwiftUI

/// The middle column: the rows of the selected place, and the "+" that adds one.
struct ListColumn: View {
    let environment: AppEnvironment
    let listFocus: FocusState<Bool>.Binding

    var body: some View {
        content
            .toolbar {
                // Pushes the button to the trailing edge of this column's part of the toolbar.
                ToolbarItem {
                    Spacer()
                }
                ToolbarItem {
                    let item = environment.newItem
                    Button {
                        environment.createNewItem()
                    } label: {
                        Label(item.title, systemImage: "plus")
                    }
                    .help(item.title)
                    .disabled(!item.isEnabled)
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch environment.navigation.front {
        case .vault:
            VaultItemList(environment: environment, listFocus: listFocus)
        case .pending:
            // The saved place is in a project, and the projects are on their way.
            List {
                SecretSkeletonRows()
            }
            .listStyle(.inset)
        case .projectsFailed(let error):
            ListPlaceholder(
                title: "Projects didn’t load",
                message: error.brief,
                action: ListPlaceholder.Action(title: "Reload") {
                    Task { await environment.projects.reloadProjects() }
                }
            )
        case .project(let project):
            ProjectPartList(environment: environment, project: project, listFocus: listFocus)
        case .secrets(let project, let listed, let folder):
            SecretsList(environment: environment, project: project, listed: listed, folder: folder, listFocus: listFocus)
        }
    }
}
