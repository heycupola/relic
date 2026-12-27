import AppKit
import RelicDesktopCore
import SwiftUI

/// SwiftUI has a `Preview` too.
private typealias Preview = RelicDesktopCore.Preview

/// The person's own previews in a project. One sheet with steps, as `EnvironmentSharesSheet`: the list, the form of
/// a new preview, and the question before a delete. A preview holds names and no value, and nobody else can use it,
/// so nothing here asks for Touch ID.
struct PreviewsSheet: View {
    static let size = CGSize(width: 480, height: 460)
    /// How many secrets the form shows, as in `TimelineSheet`.
    private static let maxRows = 300
    private static let note =
        "A preview is your own name for a few development secrets. It expires, and only you can run with it."

    private enum Step {
        case list
        case new
        case delete(Preview)
    }

    let environment: AppEnvironment
    /// As it was when the sheet opened.
    let project: Project

    @State private var step = Step.list
    @State private var failure: VaultError? = nil
    /// How the last action ended, until the next one.
    @State private var result: String? = nil
    /// True while the command of a step runs.
    @State private var isRunning = false

    @State private var name = ""
    @State private var sourceID: PreviewSource.ID? = nil
    @State private var lifetime = PreviewRules.Lifetime.h24
    /// Exact keys of the chosen source.
    @State private var ticked: Set<String> = []
    @FocusState private var isNameFocused: Bool

    private var store: ProjectStore { environment.projects }
    /// Nil until the store has heard of it.
    private var list: ProjectStore.Previews? { store.previews[project.id] }
    private var listState: ProjectStore.LoadState { list?.state ?? .loading }
    private var isList: Bool {
        if case .list = step { true } else { false }
    }

    var body: some View {
        TimelineView(.everyMinute) { context in
            content(now: context.date)
        }
        // In a step the cancel key is "Back". It never closes the sheet over a form, a question or an answer.
        .interactiveDismissDisabled(!isList)
        .background(KeyEventMonitor(handler: handleKey))
        .task { await store.loadPreviews(ofProject: project.id) }
        .onChange(of: source?.id) {
            ticked = []
            loadSecrets()
        }
        // Nothing shows the list after this, unless the sheet is open again.
        .onDisappear {
            if environment.router.sheet != .previews(project.id) { store.closePreviews(ofProject: project.id) }
        }
    }

    private func content(now: Date) -> some View {
        SheetScaffold(
            title: SheetTitle.plain(title),
            place: project.name.display,
            slot: slot(now: now),
            leading: SheetAction.openDashboard(for: failure) ?? leading(now: now),
            action: action(now: now),
            isRunning: isRunning,
            hasOwnSections: true,
            cancelTitle: "Back",
            hasCancel: !isList,
            onCancel: { show(.list) }
        ) {
            rows(now: now)
        }
    }

    /// The list has "Done" with the Return key. The cancel key closes the list too.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard isList, event.keyCode == Key.escape, Key.modifiers(event).isEmpty else { return false }
        environment.router.closeSheet()
        return true
    }

    private var title: String {
        switch step {
        case .list: "Previews"
        case .new: "New Preview"
        case .delete: "Delete this preview?"
        }
    }

    // MARK: Rows

    @ViewBuilder
    private func rows(now: Date) -> some View {
        switch step {
        case .list:
            listRows(now: now)
        case .new:
            form
        case .delete(let preview):
            Section { ShareTextRow(label: "Name", text: preview.name) }
        }
    }

    @ViewBuilder
    private func listRows(now: Date) -> some View {
        switch listState {
        case .ready:
            let previews = list?.previews ?? [], omitted = list?.omitted ?? 0
            Section {
                if previews.isEmpty, omitted == 0 {
                    Text("No previews.")
                        .foregroundStyle(.secondary)
                        .frame(minHeight: 34)
                }
                ForEach(previews) { preview in
                    PreviewRow(preview: preview, now: now, commands: [copyRun(preview), delete(preview)])
                }
            }
            if omitted > 0 {
                Section {
                    Text("""
                        This app couldn’t read \(Plural.count(omitted, "preview")). \
                        The Relic CLI lists \(omitted == 1 ? "it" : "them").
                        """)
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                }
            }
        case .failed(let error):
            Section {
                FailureBox(title: "Previews didn’t load", message: error.brief, fillsRow: true) {
                    Task { await store.loadPreviews(ofProject: project.id) }
                }
            }
        case .idle, .loading:
            Section {
                SkeletonRow(upper: 132, lower: 228, label: "Loading previews")
                SkeletonRow(upper: 98, lower: 204)
                SkeletonRow(upper: 156, lower: 216)
            }
        }
    }

    // MARK: Commands of a row

    private func copyRun(_ preview: Preview) -> MenuEntry {
        let command = TerminalCommand.runPreview(preview.name, inProject: project.id)
        return MenuEntry(title: "Copy Run Command", isAllowed: command != nil) {
            guard let command else { return }
            Pasteboard.copyText(command)
            failure = nil
            result = "Copied. Add your command after the two dashes."
        }
    }

    private func delete(_ preview: Preview) -> MenuEntry {
        MenuEntry(title: "Delete…", isEnabled: !store.isChanging) { show(.delete(preview)) }
    }

    // MARK: The form

    @ViewBuilder
    private var form: some View {
        Section {
            TextField("Name", text: Binding(get: { name }, set: { text in
                // The field also writes its text back when it only loses the keyboard.
                if text != name { failure = nil }
                name = text
            }))
            .focused($isNameFocused)
            .autocorrectionDisabled()
            Picker("From", selection: Binding(get: { source?.id }, set: { id in
                sourceID = id
                failure = nil
            })) {
                ForEach(sources) { source in
                    Text(verbatim: source.title).tag(PreviewSource.ID?.some(source.id))
                }
            }
            Picker("Expires", selection: $lifetime) {
                ForEach(PreviewRules.Lifetime.allCases, id: \.self) { lifetime in
                    Text(verbatim: lifetime.title).tag(lifetime)
                }
            }
        }
        secretRows
    }

    @ViewBuilder
    private var secretRows: some View {
        switch secretsState {
        case .ready:
            let all = secrets, holdable = holdable, refused = all.count - holdable.count
            Section {
                if all.isEmpty {
                    Text("No secrets here")
                        .foregroundStyle(.secondary)
                }
                ForEach(holdable.prefix(Self.maxRows)) { secret in
                    PreviewSecretRow(name: secret.key.display, isOn: tick(of: secret.key.exact),
                                     isEnabled: isEnabled(secret.key.exact), help: help(for: secret.key))
                }
                if holdable.count > Self.maxRows {
                    Text(verbatim: "and \((holdable.count - Self.maxRows).formatted()) more")
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text("Secrets")
            } footer: {
                if refused > 0 {
                    Text("""
                        \(Plural.count(refused, "secret")) \(refused == 1 ? "has" : "have") a name \
                        that a preview can’t hold.
                        """)
                }
            }
        case .failed(let error):
            Section("Secrets") {
                FailureBox(title: "Secrets didn’t load", message: error.brief, fillsRow: true) { loadSecrets() }
            }
        case .idle, .loading:
            Section("Secrets") {
                SkeletonRow(upper: 132, lower: 98, label: "Loading secrets")
                SkeletonRow(upper: 156, lower: 124)
            }
        }
    }

    /// From the list as it is now: a preview that wasn't made can mean that one of them is gone.
    private var sources: [PreviewSource] {
        (store.project(project.id) ?? project).environments.filter(PreviewRules.isSource).flatMap(PreviewSource.all)
    }

    private var source: PreviewSource? {
        let sources = sources
        return sources.first { $0.id == sourceID } ?? sources.first
    }

    private var secretsState: ProjectStore.LoadState {
        source.flatMap { store.contents[$0.environment.id]?.state } ?? .loading
    }

    /// All of the chosen place, also those that a preview can't hold.
    private var secrets: [ProjectSecret] {
        guard let source, let content = store.contents[source.environment.id], content.state == .ready
        else { return [] }
        let folder = source.folder?.name
        let groups = SecretListLayout.groups(of: content.secrets, folders: source.environment.folders,
                                             showing: folder?.exact, query: "", order: .name)
        return groups.first { $0.folder == folder }?.secrets ?? []
    }

    private var holdable: [ProjectSecret] {
        secrets.filter { PreviewRules.canHold($0.key.exact) }
    }

    /// Nothing that isn't on screen is ever ticked.
    private var shownKeys: [String] {
        holdable.prefix(Self.maxRows).map(\.key.exact)
    }

    /// In the order of the list, without one that left it.
    private var chosenKeys: [String] {
        shownKeys.filter(ticked.contains)
    }

    private func tick(of key: String) -> Binding<Bool> {
        Binding(get: { ticked.contains(key) }, set: { isOn in
            if isOn { ticked.insert(key) } else { ticked.remove(key) }
            failure = nil
        })
    }

    private func isEnabled(_ key: String) -> Bool {
        ticked.contains(key) || PreviewRules.canAdd(key, to: chosenKeys)
    }

    /// The key, and why it can't be ticked when the slot doesn't say it.
    private func help(for key: ListedName) -> String {
        guard chosenKeys.count < PreviewRules.maxKeys, !isEnabled(key.exact) else { return key.display }
        return "\(key.display)\nA ticked secret has the same name in other capitals."
    }

    /// Stops at the most that a preview holds.
    private var selectAll: SheetAction {
        let all = PreviewRules.selection(from: shownKeys)
        let hasAll = !all.isEmpty && chosenKeys.count == all.count
        return SheetAction(title: hasAll ? "Deselect All" : "Select All", isEnabled: !all.isEmpty && !isRunning) {
            ticked = hasAll ? [] : Set(all)
            failure = nil
        }
    }

    // MARK: Slot

    private func slot(now: Date) -> SheetSlot? {
        if let failure { return .error(failure.brief) }
        switch step {
        case .list:
            if let result { return .note(result) }
            // Nothing is said before the list is here: the sentence depends on it.
            guard listState == .ready else { return nil }
            return .note(reasonAgainstNew(now: now) ?? Self.note)
        case .new:
            if !typedName.isEmpty, let problem = nameProblem(now: now) { return .error(problem.message) }
            if chosenKeys.count >= PreviewRules.maxKeys {
                return .note("A preview holds at most \(PreviewRules.maxKeys) secrets.")
            }
            return nil
        case .delete:
            return .warning("Commands that run with it now keep their secrets. New ones fail.")
        }
    }

    /// Why nothing can be added now, or nil.
    private func reasonAgainstNew(now: Date) -> String? {
        if !project.permissions.canChange {
            return ListStatus(project: project)?.detail ?? VaultError.readOnly(detail: nil).message
        }
        if sources.isEmpty {
            return "A preview takes its secrets from an environment named dev, development or local."
        }
        if (list?.active(at: now).count ?? 0) >= PreviewRules.maxPerProject {
            return "A project can have \(PreviewRules.maxPerProject) previews."
        }
        return nil
    }

    // MARK: Buttons

    private func leading(now: Date) -> SheetAction? {
        switch step {
        case .list:
            let isEnabled = listState == .ready && !store.isChanging && reasonAgainstNew(now: now) == nil
            return SheetAction(title: "New Preview…", isEnabled: isEnabled, perform: showForm)
        case .new:
            return selectAll
        case .delete:
            return nil
        }
    }

    private func action(now: Date) -> SheetAction {
        switch step {
        case .list:
            return SheetAction(title: "Done") { environment.router.closeSheet() }
        case .new:
            let isReady = nameProblem(now: now) == nil && !chosenKeys.isEmpty && !store.isChanging
            return SheetAction(
                title: "Create", isEnabled: isReady, isBusy: isRunning, busyLabel: "Creating", perform: create
            )
        case .delete(let preview):
            return SheetAction(
                title: "Delete", isEnabled: !store.isChanging, isBusy: isRunning, busyLabel: "Deleting"
            ) {
                let store = store, id = project.id
                run(saying: "Deleted \(preview.name).") { try await store.deletePreview(preview.name, in: id) }
            }
        }
    }

    private var typedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func nameProblem(now: Date) -> PreviewRules.NameProblem? {
        PreviewRules.nameProblem(typedName, taken: (list?.active(at: now) ?? []).map(\.name))
    }

    // MARK: Actions

    private func show(_ step: Step) {
        failure = nil
        result = nil
        self.step = step
    }

    private func showForm() {
        name = ""
        sourceID = nil
        lifetime = .h24
        ticked = []
        show(.new)
        loadSecrets()
        // The field is there in the next turn.
        Task { isNameFocused = true }
    }

    /// Does nothing when they are there or on their way.
    private func loadSecrets() {
        guard case .new = step, let id = source?.environment.id else { return }
        let store = store
        Task { await store.loadSecrets(in: id) }
    }

    private func create() {
        guard let source else { return }
        let store = store, name = typedName, keys = chosenKeys, lifetime = lifetime
        run(saying: "Created \(name).") {
            try await store.createPreview(named: name, from: source.environment.id, folder: source.folder?.id,
                                          keys: keys, lifetime: lifetime)
        }
    }

    /// What the step says doesn't hold any more after these, and the list has been loaded again.
    private func endsStep(_ error: VaultError) -> Bool {
        switch (step, error) {
        case (_, .outcomeUnknown), (.delete, .notFound): true
        // The one environment that had the secrets is gone or protected.
        case (.new, _): sources.isEmpty
        default: false
        }
    }

    /// Runs the command of a step. The list is loaded again before it has answered.
    private func run(saying sentence: String, _ change: @escaping @MainActor () async throws -> Void) {
        guard !isRunning, !store.isChanging else { return }
        isRunning = true
        failure = nil
        Task {
            let ended = await environment.actions.run(.changingPreviews(of: project.id), change)
            isRunning = false
            switch ended {
            case .success?:
                show(.list)
                result = sentence
            case .failure(let error)?:
                if endsStep(error) { show(.list) }
                failure = error
            case nil:
                // The app locked, and the sheet is closed.
                break
            }
        }
    }
}

/// A place that a preview can take its secrets from: the root of an environment, or one of its folders.
private struct PreviewSource: Identifiable {
    struct ID: Hashable {
        let environment: ProjectEnvironment.ID
        let folder: ProjectFolder.ID?
    }

    let environment: ProjectEnvironment
    /// Nil for the root.
    let folder: ProjectFolder?

    var id: ID { ID(environment: environment.id, folder: folder?.id) }
    var title: String {
        [environment.name, folder?.name].compactMap { $0?.display }.joined(separator: "/")
    }

    static func all(in environment: ProjectEnvironment) -> [PreviewSource] {
        [PreviewSource(environment: environment, folder: nil)]
            + environment.folders.map { PreviewSource(environment: environment, folder: $0) }
    }
}

private extension PreviewRules.Lifetime {
    /// As the "Expires" pop-up names it.
    var title: String {
        switch self {
        case .m30: "In 30 minutes"
        case .h1: "In 1 hour"
        case .h8: "In 8 hours"
        case .h24: "In 1 day"
        case .d3: "In 3 days"
        case .d7: "In 7 days"
        }
    }
}

private struct PreviewRow: View {
    let preview: Preview
    let now: Date
    let commands: [MenuEntry]

    var body: some View {
        let place = [preview.source, preview.folder].compactMap { $0 }.joined(separator: "/")
        let end = preview.expiresAt > now ? "expires \(VaultFormat.relative(preview.expiresAt, to: now))" : "expired"
        let meta = "\(place) · \(Plural.count(preview.keys.count, "key")) · \(end)"
        let keys = preview.keys.joined(separator: ", ")
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: preview.name)
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(Color.primary)
                Text(verbatim: meta)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .truncationMode(.middle)
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .help("\(preview.name)\n\(meta)\n\(keys)")
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(preview.name), \(meta), \(keys)"))
            Menu {
                MenuEntries([commands])
            } label: {
                Label("More", systemImage: "ellipsis.circle")
            }
            .labelStyle(.iconOnly)
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("More")
            .accessibilityLabel(Text(verbatim: "More for \(preview.name)"))
        }
    }
}

/// A secret of the form with its checkbox. A click on the name ticks it, as in `TimelineSheet`.
private struct PreviewSecretRow: View {
    let name: String
    let isOn: Binding<Bool>
    let isEnabled: Bool
    let help: String

    var body: some View {
        HStack(spacing: 8) {
            Toggle(isOn: isOn) {
                Text(verbatim: name)
            }
            .toggleStyle(.checkbox)
            .labelsHidden()
            .disabled(!isEnabled)
            Text(verbatim: name)
                .font(RelicTheme.monoDataFont)
                // Dimmed with its checkbox: one that can't be ticked now.
                .foregroundStyle(isEnabled ? Color.primary : Color.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { if isEnabled { isOn.wrappedValue.toggle() } }
                .help(help)
                // The checkbox says the name.
                .accessibilityHidden(true)
        }
    }
}
