import RelicDesktopCore
import SwiftUI

/// The list column for a project: "General", the two pages about who else reads the project, then
/// one row for each environment's own page.
struct ProjectPartList: View {
    let environment: AppEnvironment
    let project: Project
    let listFocus: FocusState<Bool>.Binding
    /// The list's own selection. A click on empty space clears it, and then it takes the part
    /// back. A binding that refused the change would leave the list without a selected row.
    @State private var selection: ProjectPart?

    private var navigation: NavigationModel { environment.navigation }

    init(environment: AppEnvironment, project: Project, listFocus: FocusState<Bool>.Binding) {
        self.environment = environment
        self.project = project
        self.listFocus = listFocus
        _selection = State(initialValue: environment.navigation.selectedPart(of: project))
    }

    var body: some View {
        let part = navigation.selectedPart(of: project)
        let environments = project.listedEnvironments
        List(selection: $selection) {
            ProjectPartRow(title: "General", symbol: "gearshape", isProtected: false)
                .tag(ProjectPart.general)
                .listRowSeparator(.hidden)
            if project.listsAccessPages {
                ProjectPartRow(title: "Collaborators", symbol: "person.2", isProtected: false)
                    .tag(ProjectPart.collaborators)
                    .listRowSeparator(.hidden)
                ProjectPartRow(title: "Service Accounts", symbol: "cpu", isProtected: false)
                    .tag(ProjectPart.serviceAccounts)
                    .listRowSeparator(.hidden)
            }
            if !environments.isEmpty {
                Section {
                    ForEach(environments) { listed in
                        ProjectPartRow(
                            title: listed.name.display, symbol: "server.rack", isProtected: listed.isProtected == true
                        )
                        .tag(ProjectPart.environment(listed.id))
                        .listRowSeparator(.hidden)
                    }
                } header: {
                    Text("Environments")
                }
            }
        }
        .listStyle(.inset)
        .environment(\.defaultMinListRowHeight, 44)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            statusLine
        }
        .focused(listFocus)
        .contextMenu(forSelectionType: ProjectPart.self) { parts in
            if let listed = target(of: parts) {
                // The command is about the row that was clicked, so that row is selected first.
                MenuEntries(commands(for: listed).partContextMenu.map { group in
                    group.map { entry in
                        entry.after { navigation.part = .environment(listed.id) }
                    }
                })
            }
        } primaryAction: { parts in
            if let listed = target(of: parts) { navigation.showSecrets(of: listed.id) }
        }
        .onChange(of: selection) { _, selected in
            let part = navigation.selectedPart(of: project)
            if let selected {
                // The list also reports the selection that it was just given.
                if selected != part { navigation.part = selected }
            } else {
                selection = part
            }
        }
        // Another project, a command of the menus and a deleted environment change the part too.
        .onChange(of: part) { _, part in
            if selection != part { selection = part }
        }
        .onAppear(perform: focusAfterUnlock)
    }

    /// The environment of a context menu, a double-click or Return. The other rows have neither.
    private func target(of parts: Set<ProjectPart>) -> ProjectEnvironment? {
        guard parts.count == 1, case .environment(let id)? = parts.first else { return nil }
        return project.listedEnvironments.first { $0.id == id }
    }

    private func commands(for listed: ProjectEnvironment) -> EnvironmentCommands {
        EnvironmentCommands(environment: environment, project: project, listed: listed)
    }

    /// "General" is selected already. With the focus here, ↓ goes on to the environments.
    private func focusAfterUnlock() {
        guard navigation.takeListFocus() else { return }
        listFocus.wrappedValue = true
    }

    /// Rows of the page in front that the app couldn't read.
    private var omittedRows: ListStatus.Omitted? {
        let store = environment.projects
        switch navigation.selectedPart(of: project) {
        case .collaborators:
            guard let people = store.people[project.id], people.state == .ready, people.omitted > 0 else { return nil }
            return .init(count: people.omitted, noun: "collaborator")
        case .serviceAccounts:
            guard let accounts = store.serviceAccounts[project.id], accounts.state == .ready, accounts.omitted > 0
            else { return nil }
            return .init(count: accounts.omitted, noun: "service account")
        case .general, .environment:
            return nil
        }
    }

    @ViewBuilder
    private var statusLine: some View {
        if let status = ListStatus(project: project, omitted: omittedRows) {
            StatusLine(text: status.text, detail: status.detail)
        }
    }
}

/// A row of the project's list, in the shape of the vault's rows.
private struct ProjectPartRow: View {
    let title: String
    let symbol: String
    let isProtected: Bool

    @Environment(\.backgroundProminence) private var backgroundProminence

    var body: some View {
        // Grey is unreadable on the accent colour of a focused selection.
        let onAccent = backgroundProminence == .increased
        HStack(spacing: 10) {
            ListTile(symbol: symbol)
            Text(title)
                .font(RelicTheme.labelFont)
                .foregroundStyle(onAccent ? Color.white : Color.primary)
                .lineLimit(1)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            if isProtected {
                Image(systemName: "lock.fill")
                    .font(.system(size: 12))
                    .foregroundStyle(onAccent ? Color.white.opacity(0.86) : Color.secondary)
                    .help("Protected")
            }
        }
        .frame(height: VaultItemRow.contentHeight)
        .help(title)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: isProtected ? "\(title), protected" : title))
    }
}
