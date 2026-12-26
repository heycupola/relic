import RelicDesktopCore
import SwiftUI

/// Moves a personal project to one of the person's organizations. There is no way back, and the
/// sheet says so before "Move" can be pressed, so no question follows it.
struct MoveProjectSheet: View {
    static let size = CGSize(width: 480, height: 244)

    let environment: AppEnvironment
    let project: Project

    @State private var organizationID: Organization.ID? = nil
    @State private var access = OrganizationAccess.none
    @State private var failure: VaultError? = nil
    @State private var isRunning = false

    private var store: ProjectStore { environment.projects }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Move “\(project.name.display)” to an Organization"),
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: SheetAction(
                title: "Move",
                isEnabled: chosen != nil && !store.isChanging,
                isBusy: isRunning,
                busyShape: .lock,
                busyLabel: "Moving",
                perform: move
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            organizationRow
            EveryMemberPicker(selection: $access)
                .disabled(chosen == nil)
                .help("What every member of the organization can do in this project.")
        }
        .task { await store.loadOrganizations() }
        .onChange(of: organizationID) { failure = nil }
        .onChange(of: access) { failure = nil }
    }

    // MARK: Rows

    private var organizationRow: some View {
        LabeledContent("Organization") {
            Picker("Organization", selection: $organizationID) {
                Text("Choose…").tag(Organization.ID?.none)
                ForEach(organizations) { organization in
                    Text(verbatim: organization.name).tag(Organization.ID?.some(organization.id))
                }
            }
            .labelsHidden()
            .fixedSize()
            .disabled(organizations.isEmpty)
            // The pop-up keeps its place while the list loads, so the row is as high and nothing moves.
            .opacity(isLoading ? 0 : 1)
            .accessibilityHidden(isLoading)
            .overlay(alignment: .trailing) {
                if isLoading {
                    DotSpinner(shape: .bits, size: 14, label: "Loading organizations")
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var isLoading: Bool {
        switch store.organizations {
        case .idle, .loading: true
        case .loaded, .failed: false
        }
    }

    private var organizations: [Organization] {
        guard case .loaded(let organizations) = store.organizations else { return [] }
        return organizations.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    /// The chosen organization, while the list still has it.
    private var chosen: Organization? {
        organizations.first { $0.id == organizationID }
    }

    // MARK: Slot

    private var slot: SheetSlot {
        if let failure { return .error(failure.brief) }
        switch store.organizations {
        case .failed(let error):
            return .error("The organizations didn’t load. \(error.brief)")
        case .loaded(let organizations) where organizations.isEmpty:
            return .note("You aren’t a member of an organization.")
        case .idle, .loading, .loaded:
            break
        }
        if let chosen {
            return .warning("Admins of \(chosen.name) will be able to manage the project.\nYou can’t move it back.")
        }
        return .note("Moving a project to an organization can’t be undone.")
    }

    // MARK: Actions

    private func move() {
        guard let chosen, !isRunning, !store.isChanging else { return }
        let id = project.id
        let placement = OrganizationPlacement(organizationID: chosen.id, access: access)
        let store = store
        isRunning = true
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await store.moveProject(id, to: placement)
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                // The project is in the organization's section now. That section opens for it.
                environment.navigation.select(.project(id), revealing: true)
                environment.feedback.showToast("Moved to \(chosen.name)")
            case .failed(let error):
                isRunning = false
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }
}
