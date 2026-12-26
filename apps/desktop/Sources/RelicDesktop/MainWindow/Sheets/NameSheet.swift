import RelicDesktopCore
import SwiftUI

/// What the name sheet names: one sheet for five commands.
enum NameSubject {
    case newEnvironment(in: Project)
    case renameEnvironment(ProjectEnvironment, in: Project)
    case newFolder(in: ProjectEnvironment, project: Project)
    case renameFolder(ProjectFolder, in: ProjectEnvironment, project: Project)
    case renameProject(Project)

    var title: String {
        switch self {
        case .newEnvironment: "New Environment"
        case .renameEnvironment: "Rename Environment"
        case .newFolder: "New Folder"
        case .renameFolder: "Rename Folder"
        case .renameProject: "Rename Project"
        }
    }

    /// Where the name is given. Nothing for a project, which has no place above it.
    var place: String? {
        switch self {
        case .newEnvironment(let project):
            project.name.display
        case .renameEnvironment(let environment, let project), .newFolder(let environment, let project):
            "\(project.name.display) · \(environment.name.display)"
        case .renameFolder(let folder, let environment, let project):
            "\(project.name.display) · \(environment.name.display)/\(folder.name.display)"
        case .renameProject:
            nil
        }
    }

    var prompt: String {
        switch self {
        case .newEnvironment: "production"
        case .newFolder: "database"
        case .renameEnvironment, .renameFolder, .renameProject: ""
        }
    }

    var actionTitle: String {
        switch self {
        case .newEnvironment, .newFolder: "Create"
        case .renameEnvironment, .renameFolder, .renameProject: "Rename"
        }
    }

    /// The name before a rename.
    var currentName: String? {
        switch self {
        case .newEnvironment, .newFolder: nil
        case .renameEnvironment(let environment, _): environment.name.exact
        case .renameFolder(let folder, _, _): folder.name.exact
        case .renameProject(let project): project.name.exact
        }
    }

    /// What a rename breaks. It is said here, before the person types, and not asked again.
    /// A project's ID is what files and scripts hold, so its rename breaks nothing.
    var warning: SheetSlot? {
        switch self {
        case .renameEnvironment(let environment, _):
            var text = SheetSlot.code("relic run -e \(environment.name.display)")
            text.append(AttributedString(", CI jobs and "))
            text.append(SheetSlot.code("relic.toml"))
            text.append(AttributedString(" files use this name. They fail until they use the new one."))
            return SheetSlot(style: .warning, text: text)
        case .renameFolder(let folder, _, _):
            var text = AttributedString("Commands with ")
            text.append(SheetSlot.code("-f \(folder.name.display)"))
            text.append(AttributedString(" and profiles that name this folder fail until they use the new name."))
            return SheetSlot(style: .warning, text: text)
        case .newEnvironment, .newFolder, .renameProject:
            return nil
        }
    }

    var named: ErrorText.Named {
        switch self {
        case .newEnvironment(let project), .renameEnvironment(_, let project):
            .environment(project: project.name.display)
        case .newFolder(let environment, _), .renameFolder(_, let environment, _):
            .folder(environment: environment.name.display)
        case .renameProject:
            .project
        }
    }

    /// Runs the command. What it returns is the new row, which takes the selection.
    @MainActor
    func perform(naming name: String, in store: ProjectStore) async throws -> Place? {
        switch self {
        case .newEnvironment(let project):
            return .environment(try await store.createEnvironment(named: name, in: project.id))
        case .renameEnvironment(let environment, _):
            try await store.renameEnvironment(environment.id, to: name)
        case .newFolder(let environment, _):
            return .folder(try await store.createFolder(named: name, in: environment.id), in: environment.id)
        case .renameFolder(let folder, let environment, _):
            try await store.renameFolder(folder.id, in: environment.id, to: name)
        case .renameProject(let project):
            try await store.renameProject(project.id, to: name)
        }
        return nil
    }
}

/// The length of a project's, an environment's or a folder's name.
enum NameRule {
    /// The TUI takes this many UTF-16 units, and more are not accepted here either.
    static let maxLength = 30

    /// The start of a name that fits. A character is never cut in two.
    static func limited(_ name: String) -> String {
        var limited = name
        while limited.utf16.count > maxLength {
            limited.removeLast()
        }
        return limited
    }
}

/// Names a new environment or folder, or renames one or a project.
struct NameSheet: View {
    /// 16 points less without the place line, which a project's rename doesn't have.
    static func size(of subject: NameSubject) -> CGSize {
        CGSize(width: 420, height: subject.place == nil ? 208 : 224)
    }

    let environment: AppEnvironment
    let subject: NameSubject

    @State private var name: String
    @State private var failure: SheetSlot?
    @State private var isRunning = false
    @FocusState private var isNameFocused: Bool

    init(environment: AppEnvironment, subject: NameSubject) {
        self.environment = environment
        self.subject = subject
        _name = State(initialValue: subject.currentName ?? "")
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain(subject.title),
            place: subject.place,
            slot: failure ?? subject.warning,
            action: SheetAction(
                title: subject.actionTitle,
                isEnabled: canSubmit && !environment.projects.isChanging,
                isBusy: isRunning,
                perform: submit
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            // A rename opens with the old name selected, which is what the system does for the
            // field that takes the focus.
            TextField("Name", text: $name, prompt: Text(verbatim: subject.prompt))
                .focused($isNameFocused)
                .autocorrectionDisabled()
        }
        .onAppear { isNameFocused = true }
        .onChange(of: name) { _, typed in
            let limited = NameRule.limited(typed)
            if limited != typed { name = limited }
            // The first edit after a failure brings back what the slot said before.
            failure = nil
        }
    }

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSubmit: Bool {
        let name = trimmedName
        return !name.isEmpty && name != subject.currentName
    }

    private func submit() {
        guard canSubmit, !isRunning else { return }
        let name = trimmedName
        let subject = subject
        let store = environment.projects
        isRunning = true
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await subject.perform(naming: name, in: store)
            }
            switch result {
            case .done(let created):
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                // The new row is the result, so it is selected with the rows above it open.
                if let created { environment.navigation.select(created, revealing: true) }
            case .failed(let error):
                isRunning = false
                failure = .error(ErrorText.naming(error, subject.named))
                isNameFocused = true
            case .dropped:
                isRunning = false
            }
        }
    }
}
