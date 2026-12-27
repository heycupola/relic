import RelicDesktopCore
import SwiftUI

/// Creates a project, for the person or in one of their organizations. When that costs money
/// the CLI names the price first, and the sheet asks in its own slot.
struct NewProjectSheet: View {
    static let size = CGSize(width: 480, height: 280)

    private enum Owner: Hashable {
        case personal
        case organization(Organization.ID)
        /// The menu's last item when the organizations didn't load. It can't be chosen.
        case unavailable
    }

    let environment: AppEnvironment

    @State private var name = ""
    @State private var owner = Owner.personal
    @State private var access = OrganizationAccess.none
    @State private var failure: VaultError? = nil
    /// What the CLI said these values cost. An edit voids it.
    @State private var price: String? = nil
    @State private var isRunning = false
    @FocusState private var isNameFocused: Bool

    private var store: ProjectStore { environment.projects }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("New Project"),
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: SheetAction(
                title: price == nil ? "Create" : "Confirm",
                isEnabled: !trimmedName.isEmpty && !store.isChanging,
                isBusy: isRunning,
                busyShape: .lock,
                busyLabel: "Creating",
                perform: create
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            TextField("Name", text: $name, prompt: Text(verbatim: "shop-api"))
                .focused($isNameFocused)
                .autocorrectionDisabled()
            ownerRow
            EveryMemberPicker(selection: $access)
                .disabled(owner == .personal)
                .help("What every member of the organization can do in this project.")
        }
        .onAppear { isNameFocused = true }
        .task { await store.loadOrganizations() }
        .onChange(of: name) { _, typed in
            let limited = NameRule.limited(typed)
            if limited != typed { name = limited }
            valuesDidChange()
        }
        .onChange(of: owner) { valuesDidChange() }
        .onChange(of: access) { valuesDidChange() }
    }

    // MARK: Rows

    private var ownerRow: some View {
        Picker("Owner", selection: ownerSelection) {
            Text("Personal").tag(Owner.personal)
            if !organizations.isEmpty || organizationsFailed {
                Divider()
            }
            ForEach(organizations) { organization in
                Text(verbatim: organization.name).tag(Owner.organization(organization.id))
            }
            if organizationsFailed {
                Text("Organizations didn’t load")
                    .tag(Owner.unavailable)
                    .selectionDisabled()
            }
        }
    }

    private var ownerSelection: Binding<Owner> {
        Binding(
            get: { owner },
            set: { chosen in
                if chosen != .unavailable { owner = chosen }
            }
        )
    }

    /// By name. Until the CLI has answered, "Personal" stands alone.
    private var organizations: [Organization] {
        guard case .loaded(let organizations) = store.organizations else { return [] }
        return organizations.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private var organizationsFailed: Bool {
        if case .failed = store.organizations { true } else { false }
    }

    // MARK: Slot

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Empty until the CLI has said something, unless the plan's numbers already say that this
    /// project is one more than the plan includes.
    private var slot: SheetSlot? {
        if let failure { return .error(ErrorText.naming(failure, .project)) }
        if let price { return .price(price) }
        return limitNote.map(SheetSlot.note)
    }

    /// For a personal project, before any attempt. The numbers are the person's own, and an
    /// organization's plan is not in them.
    private var limitNote: String? {
        guard owner == .personal, let projects = store.limits?.projects, projects.limit > 0,
              projects.used >= projects.limit else { return nil }
        return "Your plan includes \(Plural.count(projects.limit, "project")) and you have \(projects.used.formatted()). Nothing is charged before you confirm."
    }

    /// The price was for the values as they were, and so was the reason of a failure.
    private func valuesDidChange() {
        price = nil
        failure = nil
    }

    // MARK: Actions

    private func create() {
        let name = trimmedName
        guard !name.isEmpty, !isRunning, !store.isChanging else { return }
        var placement: OrganizationPlacement?
        if case .organization(let id) = owner {
            placement = OrganizationPlacement(organizationID: id, access: access)
        }
        let confirmedPrice = price
        let store = store
        isRunning = true
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await store.createProject(named: name, in: placement, confirmedPrice: confirmedPrice)
            }
            switch result {
            case .done(let id):
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                // The new row is the result: selected, in view and open.
                environment.navigation.select(.project(id), revealing: true)
                environment.navigation.setOpen(true, .project(id))
            case .failed(.paymentConfirmationNeeded(let asked)):
                isRunning = false
                price = asked
            case .failed(let error):
                isRunning = false
                price = nil
                failure = error
                isNameFocused = true
            case .dropped:
                isRunning = false
            }
        }
    }
}
