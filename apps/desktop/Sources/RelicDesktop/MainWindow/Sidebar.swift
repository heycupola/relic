import RelicDesktopCore
import SwiftUI

/// The first column: the vault's sections, then the projects with their environments and folders,
/// and the account at the bottom.
struct Sidebar: View {
    let environment: AppEnvironment
    /// The list's own selection. A click on empty space clears it, and then it takes the place
    /// back. A binding that refused the change would leave the list without a selected row.
    @State private var listSelection: Place?

    private var store: VaultStore { environment.store }
    private var navigation: NavigationModel { environment.navigation }

    init(environment: AppEnvironment) {
        self.environment = environment
        _listSelection = State(initialValue: environment.navigation.place)
    }

    var body: some View {
        let kinds = VaultSection.kinds(in: store.items)
        // The review count depends on the time of day, like the list's own texts.
        TimelineView(.everyMinute) { context in
            List(selection: $listSelection) {
                SidebarVaultSection(environment: environment, kinds: kinds, now: context.date)
                SidebarProjectSections(environment: environment)
            }
            .listStyle(.sidebar)
            .contextMenu(forSelectionType: Place.self) { places in
                SidebarContextMenu(environment: environment, places: places)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            AccountBar(environment: environment)
        }
        .onChange(of: listSelection) { _, selected in
            if let selected {
                // The list also reports the selection that it was just given.
                if selected != navigation.place { navigation.select(selected) }
            } else {
                selectPlaceRow()
            }
        }
        // The menus, the other columns and a reload change the place too.
        .onChange(of: navigation.place) { selectPlaceRow() }
        // A row that comes back when the rows above it open is selected again.
        .onChange(of: isPlaceListed) { selectPlaceRow() }
        .onAppear(perform: keepSectionListed)
        .onChange(of: kinds) { keepSectionListed() }
        .onChange(of: store.phase) { keepSectionListed() }
    }

    /// Whether the sidebar has a row for the selected place right now.
    private var isPlaceListed: Bool {
        let place = navigation.place
        if case .vault(let section) = place, !hasRow(section) { return false }
        return navigation.isListed(place)
    }

    /// A kind beyond the first three has a row only while an item has that kind.
    private func hasRow(_ section: VaultSection) -> Bool {
        if case .kind = section { return VaultSection.kinds(in: store.items).contains(section) }
        return true
    }

    /// Gives the list its selection back. Without a row for the place there is nothing to
    /// select, and asking again would only have the list clear it again.
    private func selectPlaceRow() {
        let place = navigation.place
        if listSelection != place, isPlaceListed { listSelection = place }
    }

    /// When a reload removes the last item of a kind, its row goes, and All Items takes the selection.
    private func keepSectionListed() {
        guard store.phase == .ready, case .vault(let section) = navigation.place, !hasRow(section) else { return }
        navigation.fallBackToAllItems()
    }
}

/// "Vault": All Items and Review, then one row for each kind.
private struct SidebarVaultSection: View {
    let environment: AppEnvironment
    let kinds: [VaultSection]
    let now: Date
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let navigation = environment.navigation
        let reviewCount = VaultBrowser.reviewCount(in: environment.store.items, at: now)
        Section(isExpanded: Binding(
            get: { navigation.isExpanded(.vault) },
            set: { navigation.setExpanded($0, .vault) }
        )) {
            row(.all)
            row(.review)
                .badge(reviewCount)
                .accessibilityValue(reviewCount > 0 ? Text(verbatim: "\(reviewCount) to review") : Text(verbatim: ""))
            ForEach(kinds) { kind in
                row(kind)
            }
        } header: {
            Text("Vault")
        }
    }

    private func row(_ section: VaultSection) -> some View {
        Label(section.title, systemImage: section.symbolName)
            // Violet whatever accent colour the person chose in System Settings.
            .listItemTint(.fixed(RelicTheme.glyphForeground(for: colorScheme)))
            .tag(Place.vault(section))
    }
}
