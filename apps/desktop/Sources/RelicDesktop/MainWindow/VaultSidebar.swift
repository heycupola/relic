import RelicDesktopCore
import SwiftUI

/// The first column: All Items and Review, then one row for each kind.
struct VaultSidebar: View {
    let environment: AppEnvironment
    /// The list's own selection. A click on empty space clears it, and then it takes the section
    /// back. A binding that refused the change would leave the list without a selected row.
    @State private var listSelection: VaultSection?
    @Environment(\.colorScheme) private var colorScheme

    private var store: VaultStore { environment.store }

    init(environment: AppEnvironment) {
        self.environment = environment
        _listSelection = State(initialValue: environment.browser.section)
    }

    var body: some View {
        let browser = environment.browser
        let kinds = VaultSection.kinds(in: store.items)
        // The review count depends on the time of day, like the list's own texts.
        TimelineView(.everyMinute) { context in
            let reviewCount = VaultBrowser.reviewCount(in: store.items, at: context.date)
            List(selection: $listSelection) {
                Section {
                    row(.all)
                    row(.review)
                        .badge(reviewCount)
                        .accessibilityValue(reviewCount > 0 ? Text(verbatim: "\(reviewCount) to review") : Text(verbatim: ""))
                }
                Section {
                    ForEach(kinds) { kind in
                        row(kind)
                    }
                }
            }
            .listStyle(.sidebar)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            reloadingPlace
        }
        .onChange(of: listSelection) { _, selected in
            if let selected {
                browser.section = selected
            } else {
                selectSectionRow()
            }
        }
        // The menus change the section too.
        .onChange(of: browser.section) { _, section in listSelection = section }
        .onAppear(perform: keepSectionListed)
        .onChange(of: kinds) {
            keepSectionListed()
            selectSectionRow()
        }
        .onChange(of: store.phase) { keepSectionListed() }
    }

    private func row(_ section: VaultSection) -> some View {
        Label(section.title, systemImage: section.symbolName)
            // Violet whatever accent colour the person chose in System Settings.
            .listItemTint(.fixed(RelicTheme.glyphForeground(for: colorScheme)))
            .tag(section)
    }

    /// Always there, so the dots of a reload never move the rows.
    private var reloadingPlace: some View {
        ZStack(alignment: .bottomLeading) {
            Color.clear
            if store.isRefreshing, store.phase == .ready {
                DotSpinner(shape: .bits, size: 16, label: "Reloading")
                    .foregroundStyle(.secondary)
                    .padding(.leading, 18)
                    .padding(.bottom, 12)
            }
        }
        .frame(height: 40)
        .allowsHitTesting(false)
    }

    /// A kind beyond the first three has a row only while an item has that kind.
    private func hasRow(_ section: VaultSection) -> Bool {
        if case .kind = section { return VaultSection.kinds(in: store.items).contains(section) }
        return true
    }

    /// Gives the list its selection back. Without a row for the section there is nothing to
    /// select, and asking again would only have the list clear it again.
    private func selectSectionRow() {
        let section = environment.browser.section
        if listSelection != section, hasRow(section) { listSelection = section }
    }

    /// When a reload removes the last item of a kind, its row goes, and All Items takes the selection.
    private func keepSectionListed() {
        let browser = environment.browser
        guard store.phase == .ready, !hasRow(browser.section) else { return }
        browser.section = .all
    }
}
