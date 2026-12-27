import AppKit
import RelicDesktopCore
import SwiftUI

/// The list column for an environment or one of its folders: its secrets by key, or one text
/// that says why there are none.
struct SecretsList: View {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    /// Nil for the whole environment.
    let folder: ProjectFolder?
    let listFocus: FocusState<Bool>.Binding

    private var projects: ProjectStore { environment.projects }
    private var secrets: SecretsModel { environment.secrets }

    var body: some View {
        let phase = secrets.phase(of: listed.id)
        // Relative texts go stale. A new minute draws them again without another read.
        TimelineView(.everyMinute) { context in
            list(phase: phase, now: context.date)
        }
        .background(KeyEventMonitor(handler: handleKey))
        .task(id: listed.id) {
            // The arrow keys pass over rows of the sidebar. Only one that stays selected asks the CLI.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await projects.loadSecrets(in: listed.id)
        }
        .task(id: AccessKey(environmentID: listed.id, isProtected: listed.isProtected == true)) {
            // A protected environment's values need a grant, and the Value group says which the person has.
            guard listed.isProtected == true else { return }
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await projects.loadAccess(ofProject: project.id)
        }
        .onAppear { focusAfterUnlock(phase) }
        .onChange(of: phase) { _, phase in focusAfterUnlock(phase) }
        // Another environment whose list is loaded already changes no phase.
        .onChange(of: listed.id) { focusAfterUnlock(secrets.phase(of: listed.id)) }
        .onChange(of: selectedSecret?.id) { _, shown in
            // The search or a reload took the selected row away. What comes back starts hidden.
            if shown == nil { secrets.closeDetail() }
        }
    }

    private var selectedSecret: ProjectSecret? {
        secrets.selectedSecret(of: listed, folder: folder)
    }

    private func list(phase: SecretsModel.Phase, now: Date) -> some View {
        @Bindable var secrets = environment.secrets
        let groups = phase == .ready ? secrets.groups(of: listed, folder: folder) : []
        return ScrollViewReader { proxy in
            // The list stays in place while it loads and while it is empty, so it keeps the
            // keyboard focus and nothing around it moves.
            List(selection: $secrets.selection) {
                if phase == .loading {
                    SecretSkeletonRows()
                } else {
                    ForEach(groups) { group in
                        rows(of: group, now: now)
                    }
                }
            }
            .listStyle(.inset)
            .environment(\.defaultMinListRowHeight, 30)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                statusLine
            }
            .focused(listFocus)
            .contextMenu(forSelectionType: SecretID.self) { ids in
                if let context = context(of: ids) {
                    // The command is about the row that was clicked, so that row is selected first.
                    MenuEntries(SecretCommands(environment: environment, context: context).contextMenu.map { group in
                        group.map { entry in
                            entry.after { environment.secrets.selection = context.secret.id }
                        }
                    })
                }
            } primaryAction: { ids in
                if let context = context(of: ids) { copyValue(of: context) }
            }
            .overlay {
                if phase != .loading, groups.isEmpty {
                    placeholder(phase: phase)
                }
            }
            .onChange(of: secrets.selection) { _, selected in
                // A click or an arrow key has the row in view already. A new secret after a save
                // and the first result of a search may not.
                if let selected { proxy.scrollTo(selected) }
            }
            .onChange(of: phase) { _, phase in
                // A secret that was selected from the project's page, before its list was there.
                if phase == .ready, let selected = secrets.selection { proxy.scrollTo(selected) }
            }
        }
    }

    // MARK: Rows

    /// The whole environment shows each folder under its name. A folder alone needs no header.
    @ViewBuilder
    private func rows(of group: SecretGroup, now: Date) -> some View {
        if folder == nil, let name = group.folder {
            Section {
                rows(group.secrets, now: now)
            } header: {
                Text(verbatim: name.display)
                    .accessibilityAddTraits(.isHeader)
            }
        } else {
            rows(group.secrets, now: now)
        }
    }

    private func rows(_ listedSecrets: [ProjectSecret], now: Date) -> some View {
        let showsModified = secrets.sort == .dateModified
        return ForEach(listedSecrets) { secret in
            let context = SecretContext(project: project, environment: listed, secret: secret)
            SecretRow(
                secret: secret,
                environmentName: listed.name.display,
                now: now,
                showsModified: showsModified,
                isDeleting: environment.actions.busy == .deletingSecret(context.ref)
            )
            .typeSelectEquivalent(secret.key.display)
            .accessibilityAction(named: "Copy Value") { copyValue(of: context) }
            .accessibilityAction(named: "Show Value") { showValue(of: context) }
            .listRowSeparator(.hidden)
        }
    }

    // MARK: Actions

    /// The secret of a context menu, a double-click or Return. Only one row can be selected.
    private func context(of ids: Set<SecretID>) -> SecretContext? {
        guard ids.count == 1, let id = ids.first,
              let secret = projects.contents[listed.id]?.secrets.first(where: { $0.id == id }) else { return nil }
        return SecretContext(project: project, environment: listed, secret: secret)
    }

    /// Selects the secret first, so that a failure has its Value box to show in.
    private func copyValue(of context: SecretContext) {
        secrets.selection = context.secret.id
        environment.actions.copyValue(of: context)
    }

    private func showValue(of context: SecretContext) {
        secrets.selection = context.secret.id
        if !SecretCommands(environment: environment, context: context).isValueShown {
            environment.actions.toggleValue(of: context)
        }
    }

    /// Space shows the selected secret's value, or hides it, while the list has the keyboard.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard Key.modifiers(event).isEmpty, event.charactersIgnoringModifiers == " ",
              listFocus.wrappedValue, !(event.window?.firstResponder is NSText),
              !environment.router.isPresenting, let secret = selectedSecret else { return false }
        environment.actions.toggleValue(of: SecretContext(project: project, environment: listed, secret: secret))
        return true
    }

    /// After the list loads nothing is selected. With the focus here, ↓ selects the first row.
    private func focusAfterUnlock(_ phase: SecretsModel.Phase) {
        guard phase == .ready, environment.navigation.takeListFocus() else { return }
        listFocus.wrappedValue = true
    }

    // MARK: Status and placeholder

    @ViewBuilder
    private var statusLine: some View {
        if let status = ListStatus(project: project, content: projects.contents[listed.id]) {
            StatusLine(text: status.text, detail: status.detail)
        }
    }

    private func placeholder(phase: SecretsModel.Phase) -> ListPlaceholder {
        if case .failed(let error) = phase {
            return ListPlaceholder(
                title: "The secrets didn’t load",
                message: error.brief,
                action: ListPlaceholder.Action(title: "Reload") {
                    Task { await environment.projects.reloadSecrets(in: listed.id) }
                }
            )
        }
        let query = secrets.query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.isEmpty else { return noResults(for: query) }
        let title = "No secrets in \(folder?.name.display ?? listed.name.display)"
        if project.permissions.canChange {
            return ListPlaceholder(
                title: title,
                action: ListPlaceholder.Action(title: "New Secret", isProminent: true) {
                    environment.createNewItem()
                }
            )
        }
        return ListPlaceholder(
            title: title,
            message: project.readOnlyReason == .sharedWithYou
                ? "The project owner hasn’t added any secrets to this environment yet."
                : nil
        )
    }

    private func noResults(for query: String) -> ListPlaceholder {
        guard let folder else {
            return ListPlaceholder(title: "No results for “\(query)”")
        }
        let elsewhere = secrets.groups(of: listed, folder: nil)
        return ListPlaceholder(
            title: "No results for “\(query)” in \(folder.name.display)",
            // The query stays, and the selection with it when the environment lists the secret.
            action: elsewhere.isEmpty ? nil : ListPlaceholder.Action(title: "Search \(listed.name.display)") {
                environment.navigation.select(.environment(listed.id), revealing: true, keepingQuery: true)
            }
        )
    }
}

/// What the list of requests and grants is asked for: an environment, once it is protected.
private struct AccessKey: Equatable {
    let environmentID: ProjectEnvironment.ID
    let isProtected: Bool
}
