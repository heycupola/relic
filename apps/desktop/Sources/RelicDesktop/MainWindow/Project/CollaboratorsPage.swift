import RelicDesktopCore
import SwiftUI

/// Who else reads a project: its collaborators, and for an organization's project the members
/// who wait for its key and a key that has to be replaced. The page shows a skeleton until every
/// call behind it has answered, so nothing arrives late.
struct CollaboratorsPage: View {
    let environment: AppEnvironment
    let project: Project
    let now: Date

    private var store: ProjectStore { environment.projects }

    var body: some View {
        let people = store.people[project.id]
        let loaded = people?.state == .ready ? people : nil
        let projectID = project.id
        Form {
            Section {
                rows(people)
            } header: {
                header(isLoaded: loaded != nil)
            } footer: {
                underList(loaded)
            }
            if let waiting = loaded?.waiting, !waiting.isEmpty {
                waitingSection(waiting)
            }
            if let rotation = loaded?.pendingRotation {
                Section {
                    KeyRotationRow(environment: environment, project: project, rotation: rotation, now: now)
                } header: {
                    Text("Key rotation")
                }
            }
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
        .task(id: projectID) {
            // The arrow keys pass over rows of the project's list. Only one that stays selected asks the CLI.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await environment.projects.loadPeople(ofProject: projectID)
        }
    }

    // MARK: Header

    /// "Add…" waits for the list, so that its sheet knows who is there and what the plan includes.
    /// The Project menu's command doesn't wait. Its sheet then leaves that to the CLI's answer.
    private func header(isLoaded: Bool) -> some View {
        let name = project.name.display
        var add = ProjectCommands(environment: environment, project: project).addCollaborator("Add…")
        if !isLoaded { add.isEnabled = false }
        return DetailHeader(
            symbol: "person.2",
            title: "Collaborators",
            subtitle: name,
            subtitleHelp: name,
            spokenText: "Collaborators of \(name)",
            trailing: add,
            trailingSpoken: "Add Collaborator"
        )
    }

    // MARK: The list

    @ViewBuilder
    private func rows(_ people: ProjectStore.People?) -> some View {
        switch people?.state {
        case .ready?:
            let collaborators = people?.collaborators ?? []
            if collaborators.isEmpty {
                Text("No collaborators")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(collaborators) { collaborator in
                    CollaboratorRow(environment: environment, project: project, collaborator: collaborator)
                }
            }
        case .failed(let error)?:
            FailureBox(title: "Collaborators didn’t load", message: error.brief, fillsRow: true) {
                reload()
            }
        case .idle?, .loading?, nil:
            // Until the store has heard of the list, it is on its way.
            SkeletonRow(upper: 132, lower: 176, label: "Loading collaborators")
            SkeletonRow(upper: 104, lower: 152)
            SkeletonRow(upper: 148, lower: 168)
        }
    }

    /// The list is usable without the two calls about the organization. What they would have
    /// shown is named, so that nobody reads their absence as "nobody waits".
    @ViewBuilder
    private func underList(_ people: ProjectStore.People?) -> some View {
        if let people, people.waitingFailure != nil || people.rotationFailure != nil {
            VStack(spacing: 8) {
                if let error = people.waitingFailure {
                    FailureBox(title: "Waiting members didn’t load", message: error.brief) {
                        reload()
                    }
                }
                if let error = people.rotationFailure {
                    FailureBox(title: "Pending rotations didn’t load", message: error.brief) {
                        reload()
                    }
                }
            }
            // With the form's own space above a footer, about 20 points under the group.
            .padding(.top, 12)
        }
    }

    private func reload() {
        let projectID = project.id
        Task { await environment.projects.reloadPeople(ofProject: projectID) }
    }

    // MARK: Members who wait

    /// Members of the organization who have access by role and no copy of the project key yet.
    private func waitingSection(_ members: [WaitingMember]) -> some View {
        Section {
            ForEach(members) { member in
                WaitingMemberRow(environment: environment, project: project, member: member)
            }
        } header: {
            Text("Waiting for access")
        } footer: {
            Text("Giving access encrypts the project key for them on this Mac.")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .textCase(nil)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// One collaborator: the person, their role in an organization's project, and "Remove…". An
/// organization's admin can't be changed here, and the row says why.
private struct CollaboratorRow: View {
    let environment: AppEnvironment
    let project: Project
    let collaborator: Collaborator

    private var store: ProjectStore { environment.projects }
    /// What the controls call the person.
    private var who: String { collaborator.name ?? collaborator.email }

    var body: some View {
        HStack(spacing: 8) {
            PersonLabel(
                name: collaborator.name, email: collaborator.email, spokenSuffix: spokenRole,
                spokenHint: collaborator.role == .admin ? adminReason : nil
            )
            if collaborator.role == .admin {
                Text("Admin")
                    .foregroundStyle(.secondary)
                    .help(adminReason)
                    .accessibilityHidden(true)
            } else {
                // Only an organization's project has roles: the CLI takes one for nothing else.
                if project.organization != nil {
                    rolePicker
                }
                removeButton
            }
        }
    }

    private var spokenRole: String? {
        switch collaborator.role {
        case .admin: "admin"
        case .editor: project.organization == nil ? nil : "can edit"
        case .viewer: project.organization == nil ? nil : "can view"
        }
    }

    private var adminReason: String {
        let organization = project.organization?.name ?? "the organization"
        return "Admins of \(organization) manage every project of the organization."
    }

    /// A choice applies at once. While it is saved the pop-up keeps its place under the dots, so
    /// the row is as wide and nothing moves.
    private var rolePicker: some View {
        let isSaving = environment.actions.busy == .settingRole(collaborator.id)
        return Picker(selection: role) {
            Text("Can view").tag(CollaboratorRole.viewer)
            Text("Can edit").tag(CollaboratorRole.editor)
        } label: {
            Text(verbatim: "Role of \(who)")
        }
        .pickerStyle(.menu)
        .labelsHidden()
        .fixedSize()
        // Without a plan nobody gets more access. Removing still works.
        .disabled(store.isChanging || project.isRestricted == true)
        .opacity(isSaving ? 0 : 1)
        .accessibilityHidden(isSaving)
        .overlay {
            if isSaving {
                DotSpinner(shape: .bits, size: 14, label: "Saving")
                    .foregroundStyle(.secondary)
            }
        }
    }

    /// The pop-up shows what the list says, so a failure brings the old role back by itself.
    private var role: Binding<CollaboratorRole> {
        Binding(
            get: { collaborator.role },
            set: { environment.actions.chooseRole($0, of: collaborator, in: project) }
        )
    }

    /// The store knows which removal runs, also after a lock: the command takes minutes and goes on.
    private var removeButton: some View {
        let isRemoving = store.removing.map { $0.project == project.id && $0.share == collaborator.id } ?? false
        return Button {
            if !isRemoving { environment.actions.askToRemove(collaborator, from: project) }
        } label: {
            BusyLabel(
                title: "Remove…", isBusy: isRemoving, shape: .lock, size: 14, dotColor: .secondary,
                busyLabel: "Removing \(collaborator.email)"
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRemoving && store.isChanging)
        .accessibilityLabel(Text(verbatim: isRemoving ? "Removing \(collaborator.email)" : "Remove \(who)"))
    }
}

/// A member who waits for the project key, with "Give Access" when they can take it.
private struct WaitingMemberRow: View {
    private static let passwordReason = "They have to sign in to Relic and set a master password first."

    let environment: AppEnvironment
    let project: Project
    let member: WaitingMember

    var body: some View {
        HStack(spacing: 8) {
            PersonLabel(
                name: member.name, email: member.email,
                spokenSuffix: member.canApprove ? nil : "no master password yet",
                spokenHint: member.canApprove ? nil : Self.passwordReason
            )
            if member.canApprove {
                giveAccessButton
            } else {
                // Nobody can encrypt a key for a person who has no keys of their own yet.
                Text("No master password yet")
                    .foregroundStyle(.secondary)
                    .help(Self.passwordReason)
                    .accessibilityHidden(true)
            }
        }
    }

    /// The store asks for Touch ID or the login password before it runs the command.
    private var giveAccessButton: some View {
        let store = environment.projects
        let isRunning = environment.actions.busy == .givingAccess(member.id, in: project.id)
        let dots = GuardedDots(store.guarded, command: .lock, label: "Giving access")
        let who = member.name ?? member.email
        return Button {
            if !isRunning { environment.actions.giveAccess(to: member, in: project) }
        } label: {
            BusyLabel(
                title: "Give Access", isBusy: isRunning, shape: dots.shape, size: 14, dotColor: .secondary,
                busyLabel: dots.label
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRunning && (store.isChanging || project.isRestricted == true))
        .accessibilityLabel(Text(verbatim: isRunning ? dots.label : "Give \(who) access"))
    }
}

/// The one row of "Key rotation": somebody who left the organization still has a copy of the
/// project key, until it is replaced.
private struct KeyRotationRow: View {
    let environment: AppEnvironment
    let project: Project
    let rotation: PendingRotation
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let sentence = sentence
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text("The project key has to be rotated")
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(Color.primary)
                Text(verbatim: sentence)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(RelicTheme.warning(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "The project key has to be rotated. \(sentence)"))
            rotateButton
        }
    }

    private var sentence: String {
        let who = rotation.removedEmail ?? "A member"
        let day = VaultFormat.shortDay(rotation.requestedAt, now: now)
        return "\(who) was removed on \(day). Their copy of the key works until it is rotated."
    }

    /// Enabled without a plan too: it takes access away.
    private var rotateButton: some View {
        let store = environment.projects
        let isRotating = store.rotating == project.id
        return Button {
            if !isRotating { environment.actions.askToRotateKey(of: project) }
        } label: {
            BusyLabel(
                title: "Rotate Key…", isBusy: isRotating, shape: .lock, size: 14, dotColor: .secondary,
                busyLabel: "Rotating the key"
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRotating && store.isChanging)
        .accessibilityLabel(isRotating ? "Rotating the key" : "Rotate Key")
    }
}
