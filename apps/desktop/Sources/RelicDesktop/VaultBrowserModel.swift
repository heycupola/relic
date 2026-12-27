import Foundation
import Observation
import RelicDesktopCore

/// What the main window shows of the vault, shared by its views and the app menus.
@MainActor
@Observable
final class VaultBrowserModel {
    @ObservationIgnored private let settings: AppSettings
    @ObservationIgnored private let store: VaultStore
    @ObservationIgnored private let feedback: WindowFeedback

    /// Follows the sidebar's place, and keeps its last value while a project is selected there.
    /// The selection stays when the new section also lists the selected item, so the detail pane
    /// doesn't go blank between "All Items" and the item's kind. Otherwise it is cleared.
    var section: VaultSection = .all {
        didSet {
            guard section != oldValue, let selected = selection else { return }
            let now = Date()
            let isListed = store.items.contains { $0.id == selected && section.contains($0, at: now) }
            if !isListed { selection = nil }
        }
    }

    var query = ""

    /// Another item starts with its fields hidden.
    var selection: VaultItem.ID? {
        didSet {
            if selection != oldValue { onSelectionChange() }
        }
    }

    /// Hides a value that is on screen. The values are with the projects, which this model doesn't know.
    @ObservationIgnored var onSelectionChange: @MainActor () -> Void = {}

    var sort: VaultSort {
        get { settings.vaultSort }
        set { settings.vaultSort = newValue }
    }

    init(settings: AppSettings, store: VaultStore, feedback: WindowFeedback) {
        self.settings = settings
        self.store = store
        self.feedback = feedback
    }

    /// The selected item, or nil when the section or the search leaves it out of the list.
    func selectedItem(at now: Date = Date()) -> VaultItem? {
        guard let selection, let item = store.items.first(where: { $0.id == selection }) else { return nil }
        return VaultBrowser.items(in: [item], of: section, matching: query, sortedBy: sort, now: now).first
    }

    func copyReference(of item: VaultItem) {
        store.noteActivity()
        Pasteboard.copyReference(item.id)
        feedback.showToast("Copied reference")
    }

    /// Clears everything that came from the vault. The section and the sort order stay.
    func reset() {
        query = ""
        selection = nil
    }
}
