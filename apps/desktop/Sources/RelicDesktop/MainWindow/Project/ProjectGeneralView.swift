import RelicDesktopCore
import SwiftUI

/// A project's own page: whose it is, its ID, and what is due for rotation in its environments.
struct ProjectGeneralView: View {
    let environment: AppEnvironment
    let project: Project
    let now: Date

    private var commands: ProjectCommands {
        ProjectCommands(environment: environment, project: project)
    }

    var body: some View {
        let reportOwner = showsRotation ? project.id : nil
        Form {
            Section {
                idRow
                if project.permissions.canSetOrganizationAccess, let access = project.organizationAccess {
                    ProjectAccessRow(environment: environment, project: project, access: access)
                }
                if project.isArchived {
                    archivedRows
                }
            } header: {
                header
            } footer: {
                underFirstGroup
            }
            // Last, so that the report, which answers late, arrives under everything else.
            if showsRotation {
                ProjectRotationSection(environment: environment, project: project, now: now)
            }
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
        .task(id: reportOwner) {
            guard let reportOwner else { return }
            // The arrow keys pass over rows of the sidebar. Only one that stays selected asks the CLI.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await environment.projects.loadRotation(ofProject: reportOwner)
        }
    }

    /// Only a project with environments that can be listed has a rotation state.
    private var showsRotation: Bool {
        !project.listedEnvironments.isEmpty
    }

    // MARK: Header

    private var header: some View {
        let name = project.name.display
        return DetailHeader(
            symbol: "shippingbox",
            title: name,
            subtitle: owner,
            spokenText: "\(name), project, \(owner)",
            more: commands.moreMenu
        )
    }

    /// Whose the project is.
    private var owner: String {
        if let organization = project.organization { return organization.name ?? "Organization" }
        return project.isShared ? "Shared with you" : "Personal"
    }

    // MARK: First group

    /// The ID is what `relic.toml` and `--project` take.
    private var idRow: some View {
        LabeledContent("Project ID") {
            HStack(spacing: 8) {
                Text(verbatim: project.id)
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Button("Copy") {
                    environment.actions.copyID(of: project)
                }
                .controlSize(.small)
                .fixedSize()
                .accessibilityLabel("Copy Project ID")
            }
        }
    }

    /// An archived project has no rows in the sidebar, so its environments are named here.
    @ViewBuilder
    private var archivedRows: some View {
        let unarchive = commands.unarchive
        if unarchive.isAllowed {
            let isRunning = environment.actions.busy == .unarchiving(project.id)
            LabeledContent("Archived") {
                Button {
                    if !isRunning { unarchive.perform() }
                } label: {
                    BusyLabel(
                        title: "Unarchive", isBusy: isRunning, shape: .bits, size: 14, dotColor: .secondary,
                        busyLabel: "Working"
                    )
                }
                .controlSize(.small)
                .disabled(!isRunning && !unarchive.isEnabled)
            }
        }
        if !project.environments.isEmpty {
            LabeledContent("Environments") {
                Text(verbatim: project.environments.map(\.name.display).joined(separator: ", "))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.trailing)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: Under the first group

    @ViewBuilder
    private var underFirstGroup: some View {
        if let reason = project.loadError {
            FailureBox(title: "Environments didn’t load", message: reason) {
                Task { await environment.projects.reloadProjects() }
            }
            // With the form's own space above a footer, about 20 points under the first group.
            .padding(.top, 12)
        } else if !project.isArchived, project.environments.isEmpty {
            noEnvironments
        }
    }

    private var noEnvironments: some View {
        let create = commands.newEnvironment
        return VStack(spacing: 0) {
            Text("No environments yet")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color.primary)
            if let message = emptyMessage(mayCreate: create.isAllowed) {
                Text(message)
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 300)
                    .padding(.top, 3)
            }
            if create.isAllowed {
                Button("New Environment") {
                    create.perform()
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .disabled(!create.isEnabled)
                .padding(.top, 12)
            }
        }
        .textCase(nil)
        .frame(maxWidth: .infinity)
        // With the form's own space above a footer, about 34 points under the group.
        .padding(.top, 26)
    }

    /// Nil for a project that the person could change if it weren't read-only. The status line
    /// under the list says why it is.
    private func emptyMessage(mayCreate: Bool) -> String? {
        if mayCreate { return "Create an environment like development or production to start adding secrets." }
        return project.canEdit ? nil : "The project owner hasn’t created an environment yet."
    }
}

/// "Every member": what every member of the organization may do in this project. Less access
/// applies at once, more access asks first.
private struct ProjectAccessRow: View {
    let environment: AppEnvironment
    let project: Project
    /// What the project list says. The pop-up shows it again after "Cancel" and after a failure.
    let access: OrganizationAccess

    var body: some View {
        let isSaving = environment.actions.busy == .settingAccess(project.id)
        LabeledContent("Every member") {
            EveryMemberPicker(selection: selection)
                .labelsHidden()
                .fixedSize()
                .disabled(environment.projects.isChanging)
                // The pop-up keeps its place while it saves, so the row is as high and nothing moves.
                .opacity(isSaving ? 0 : 1)
                .accessibilityHidden(isSaving)
                .overlay(alignment: .trailing) {
                    if isSaving {
                        DotSpinner(shape: .bits, size: 14, label: "Saving")
                            .foregroundStyle(.secondary)
                    }
                }
        }
    }

    private var selection: Binding<OrganizationAccess> {
        Binding(
            get: { access },
            set: { environment.actions.chooseAccess($0, of: project) }
        )
    }
}
