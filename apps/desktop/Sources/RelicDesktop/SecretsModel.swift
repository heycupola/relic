import Foundation
import Observation
import RelicDesktopCore

/// What the secrets list shows, shared by its views and the app menus: the selected secret, the
/// search text, the order, and which part of the selected secret's history is open.
@MainActor
@Observable
final class SecretsModel {
    @ObservationIgnored private let settings: AppSettings
    @ObservationIgnored private let store: ProjectStore
    @ObservationIgnored private var cache: (key: LayoutKey, groups: [SecretGroup])?
    /// The environments whose rows have been on screen since they loaded.
    @ObservationIgnored private var settled: Set<ProjectEnvironment.ID> = []

    /// Another secret starts with its value hidden and its history closed.
    var selection: SecretID? {
        didSet {
            if selection != oldValue { closeDetail() }
        }
    }

    var query = ""
    private(set) var isHistoryOpen = false

    /// The version that "Show Value" and "Restore…" act on. Another one closes the popover.
    var selectedVersion: Int? {
        didSet {
            if selectedVersion != oldValue { hideVersionValue() }
        }
    }

    var sort: SecretSortOrder {
        get { settings.secretSort }
        set { settings.secretSort = newValue }
    }

    init(settings: AppSettings, store: ProjectStore) {
        self.settings = settings
        self.store = store
    }

    // MARK: The list in front

    /// Whether an environment's list is there to be shown.
    enum Phase: Equatable {
        case loading
        case failed(VaultError)
        case ready
    }

    /// The list waits for both of its calls: the names, and the rotation report that usually answers
    /// later and makes some rows two lines high. Once its rows are on screen they stay, also while
    /// a report that failed is asked for again.
    func phase(of environmentID: ProjectEnvironment.ID) -> Phase {
        guard let content = store.contents[environmentID] else { return .loading }
        switch content.state {
        case .idle, .loading:
            settled.remove(environmentID)
            return .loading
        case .failed(let error):
            settled.remove(environmentID)
            return .failed(error)
        case .ready:
            if content.rotationState == .loading, !settled.contains(environmentID) { return .loading }
            settled.insert(environmentID)
            return .ready
        }
    }

    /// The rows of an environment or of one of its folders, as the search and the order leave them.
    func groups(of environment: ProjectEnvironment, folder: ProjectFolder?) -> [SecretGroup] {
        let key = LayoutKey(
            secrets: store.contents[environment.id]?.secrets ?? [],
            folders: environment.folders,
            folder: folder?.name.exact,
            query: query,
            order: sort
        )
        // The list, the detail pane and the menus all ask, and sorting a thousand keys takes a moment.
        if let cache, cache.key == key { return cache.groups }
        let groups = SecretListLayout.groups(
            of: key.secrets, folders: key.folders, showing: key.folder, query: key.query, order: key.order
        )
        cache = (key, groups)
        return groups
    }

    /// The selected secret, or nil when the place or the search leaves it out of the list.
    func selectedSecret(of environment: ProjectEnvironment, folder: ProjectFolder?) -> ProjectSecret? {
        guard let selection else { return nil }
        for group in groups(of: environment, folder: folder) {
            if let secret = group.secrets.first(where: { $0.id == selection }) { return secret }
        }
        return nil
    }

    /// Whether the CLI gave the dates that "Date Modified" sorts by.
    func hasDates(in environmentID: ProjectEnvironment.ID) -> Bool {
        store.contents[environmentID]?.secrets.contains { $0.details != nil } ?? false
    }

    // MARK: History

    func toggleHistory(of ref: SecretRef) {
        if isHistoryOpen {
            closeHistory()
        } else {
            isHistoryOpen = true
            Task { await store.loadHistory(of: ref) }
        }
    }

    func closeHistory() {
        isHistoryOpen = false
        selectedVersion = nil
        store.closeHistory()
    }

    /// Selects a version, or clears the selection when it is the selected one.
    func toggleVersion(_ version: Int) {
        selectedVersion = selectedVersion == version ? nil : version
    }

    /// For when the selected secret leaves the screen: another one is selected, or the search or
    /// a reload takes its row away. What comes back later starts hidden and closed.
    func closeDetail() {
        isHistoryOpen = false
        selectedVersion = nil
        store.values.hide()
        store.closeHistory()
    }

    /// A version's value belongs to the selected row. The current value in the Value group stays.
    private func hideVersionValue() {
        switch store.values.state {
        case .authenticating(.showVersion), .loading(.showVersion), .shown(.version, _):
            store.values.hide()
        case .hidden, .authenticating, .loading, .shown, .failed:
            break
        }
    }

    /// Clears everything that came from a project. The order stays.
    func reset() {
        selection = nil
        query = ""
        isHistoryOpen = false
        selectedVersion = nil
        cache = nil
        settled = []
    }

    private struct LayoutKey: Equatable {
        let secrets: [ProjectSecret]
        let folders: [ProjectFolder]
        let folder: String?
        let query: String
        let order: SecretSortOrder
    }
}
