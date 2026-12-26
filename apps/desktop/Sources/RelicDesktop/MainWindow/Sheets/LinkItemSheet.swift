import RelicDesktopCore
import SwiftUI

/// Links one field of a vault item to an environment, as a variable of the person's own
/// development runs. The project isn't changed and nobody else gets the value. From then on
/// those runs print the field without a question, so "Link" asks for Touch ID or the login
/// password first.
struct LinkItemSheet: View {
    static let size = CGSize(width: 480, height: 352)

    let environment: AppEnvironment
    let item: VaultItem
    /// The item's field names without the expiry's, as its page listed them.
    let fields: [String]

    @State private var field: String
    @State private var projectID: Project.ID?
    @State private var environmentID: ProjectEnvironment.ID?
    @State private var folderID: ProjectFolder.ID?
    @State private var variable = ""
    @State private var failure: VaultError?
    /// The link that the CLI found a project secret in the way of, with what it said. The same
    /// link is then "Link Anyway". An edit makes another link, and the button is "Link" again.
    @State private var refused: (link: NewVaultLink, warning: String)?
    @State private var isRunning = false
    @FocusState private var isVariableFocused: Bool

    init(environment: AppEnvironment, item: VaultItem, fields: [String]) {
        self.environment = environment
        self.item = item
        self.fields = fields
        let preferred = item.kind == .login ? "password" : "value"
        _field = State(initialValue: fields.contains(preferred) ? preferred : fields.first ?? "")
    }

    private var store: VaultStore { environment.store }
    private var projects: ProjectStore { environment.projects }

    var body: some View {
        let verdict = verdict
        SheetScaffold(
            title: SheetTitle.plain("Link “\(item.name)” to an Environment"),
            slot: verdict.slot,
            action: action(verdict),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            Picker("Field", selection: $field) {
                ForEach(fields, id: \.self) { name in
                    Text(verbatim: name).tag(name)
                }
            }
            projectRow
            environmentRow
            folderRow
            TextField("Variable", text: $variable, prompt: Text(verbatim: "API_KEY"))
                .font(RelicTheme.monoDataFont)
                .autocorrectionDisabled()
                .focused($isVariableFocused)
        }
        // The answer is a link that hands out a value. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
        .onAppear { isVariableFocused = true }
        .onChange(of: projectID) {
            // The first environment that a link can go to. The pop-up has the others.
            environmentID = environments.first?.id
            folderID = nil
            failure = nil
        }
        .onChange(of: environmentID) {
            folderID = nil
            failure = nil
        }
        .onChange(of: field) { failure = nil }
        .onChange(of: folderID) { failure = nil }
        .onChange(of: variable) { failure = nil }
    }

    // MARK: Rows

    /// Every project that is not archived, in the sidebar's sections.
    private var sections: [ProjectSection] {
        guard projects.state == .ready else { return [] }
        return ProjectSidebar.sections(of: projects.projects.filter { !$0.isArchived }).filter { !$0.projects.isEmpty }
    }

    private var projectRow: some View {
        let sections = sections
        return Picker("Project", selection: $projectID) {
            Text("Choose…").tag(Project.ID?.none)
            if sections.count == 1 {
                projectChoices(sections[0])
            } else {
                // With more than one section, each says whose projects it lists.
                ForEach(sections) { section in
                    Section(section.title) {
                        projectChoices(section)
                    }
                }
            }
        }
        .disabled(sections.isEmpty)
    }

    private func projectChoices(_ section: ProjectSection) -> some View {
        ForEach(section.projects) { project in
            Text(verbatim: project.name.display).tag(Project.ID?.some(project.id))
        }
    }

    private var project: Project? {
        guard let projectID else { return nil }
        return projects.project(projectID)
    }

    /// Links go to the environments that a person's own development runs use, and to no other.
    private var environments: [ProjectEnvironment] {
        project?.environments.filter { VaultLink.accepts(environmentNamed: $0.name.exact) } ?? []
    }

    private var listed: ProjectEnvironment? {
        environments.first { $0.id == environmentID }
    }

    private var environmentRow: some View {
        Picker("Environment", selection: $environmentID) {
            if environments.isEmpty {
                Text("None").tag(ProjectEnvironment.ID?.none)
            }
            ForEach(environments) { listed in
                Text(verbatim: listed.name.display).tag(ProjectEnvironment.ID?.some(listed.id))
            }
        }
        .disabled(environments.isEmpty)
    }

    /// A folder whose name can't be an argument can't be linked to from here.
    private var folders: [ProjectFolder] {
        listed?.folders.filter(\.name.isAddressable) ?? []
    }

    private var folderRow: some View {
        Picker("Folder", selection: $folderID) {
            Text("No folder").tag(ProjectFolder.ID?.none)
            ForEach(folders) { folder in
                Text(verbatim: folder.name.display).tag(ProjectFolder.ID?.some(folder.id))
            }
        }
        .disabled(folders.isEmpty)
    }

    // MARK: Slot and button

    private struct Verdict {
        let slot: SheetSlot
        /// The link as the form has it. Nil while something is missing or wrong.
        var link: NewVaultLink?
        var replaces = false
    }

    /// The first that applies.
    private var verdict: Verdict {
        if case .failed = projects.state {
            return Verdict(slot: .error("Projects didn’t load. Reload and try again."))
        }
        if let project, environments.isEmpty {
            return Verdict(slot: .error(
                "Links go to an environment named dev, development or local. \(project.name.display) has none."
            ))
        }
        if let reason = SecretKeyRule.reason(against: variable) {
            return Verdict(slot: .error(reason))
        }
        let link = link
        if let failure { return Verdict(slot: .error(failure.brief), link: link) }
        if let link, let refused, refused.link == link {
            return Verdict(slot: .warning(refused.warning), link: link, replaces: true)
        }
        return Verdict(
            slot: SheetSlot(style: .note, text: InlineCode.attributed(
                "Your own `relic run --personal` and `relic dev` get this field as the variable. Nobody else does, and the project isn’t changed."
            )),
            link: link
        )
    }

    /// What the form says, once it says everything.
    private var link: NewVaultLink? {
        guard let project, let listed, !variable.isEmpty, fields.contains(field) else { return nil }
        let folder = folders.first { $0.id == folderID }
        return NewVaultLink(
            field: field, variable: variable, projectID: project.id, environment: listed.name.exact,
            folder: folder?.name.exact
        )
    }

    private func action(_ verdict: Verdict) -> SheetAction {
        // The store asks for Touch ID or the login password before it runs the command.
        let dots = GuardedDots(store.guarded, command: .bits, label: "Linking")
        return SheetAction(
            title: verdict.replaces ? "Link Anyway" : "Link",
            isEnabled: verdict.link != nil && !store.isSaving,
            isBusy: isRunning, busyShape: dots.shape, busyLabel: dots.label,
            perform: { send(verdict) }
        )
    }

    // MARK: Action

    private func send(_ verdict: Verdict) {
        guard var link = verdict.link, !isRunning, !store.isSaving else { return }
        let asked = link
        link.replacesExisting = verdict.replaces
        let store = store, id = item.id
        isRunning = true
        failure = nil
        Task {
            switch await environment.actions.submit({ try await store.link(id, as: link) }) {
            case .done:
                // The dots stay while the sheet closes. The new row of "Links" is the result.
                environment.router.closeSheet()
                Announcer.announce("Linked \(link.variable)")
            case .failed(.authenticationCancelled):
                // The person knows what they did.
                isRunning = false
            case .failed(let error):
                isRunning = false
                if case .linkWouldReplace = error {
                    // The slot asks, and the button says what a second press does.
                    refused = (asked, error.message)
                } else {
                    failure = error
                }
            case .dropped:
                isRunning = false
            }
        }
    }
}
