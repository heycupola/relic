import Foundation
import Observation
import RelicDesktopCore

/// Which place the sidebar selects, which of its rows are open, and what that puts in front of the
/// list and detail columns. Everything it saves is an ID.
@MainActor
@Observable
final class NavigationModel {
    /// What the list and detail columns show.
    enum Front: Equatable {
        case vault(VaultSection)
        /// A place in a project while the projects load.
        case pending
        case projectsFailed(VaultError)
        case project(Project)
        case secrets(Project, ProjectEnvironment, ProjectFolder?)
    }

    @ObservationIgnored private let settings: AppSettings
    @ObservationIgnored private let store: ProjectStore
    @ObservationIgnored private let browser: VaultBrowserModel
    /// Runs after every change of the place. The argument is true when the search text stays.
    @ObservationIgnored var onPlaceChange: @MainActor (Bool) -> Void = { _ in }

    private(set) var place: Place
    /// The selected row of the project's own list.
    var part: ProjectPart = .general
    /// The rows above the place, the project first, from when the place was last found. A place
    /// that goes away falls back to the nearest of them.
    @ObservationIgnored private var trail: [Place]
    /// The place to go back to when the projects load after a failure.
    @ObservationIgnored private var wanted: (place: Place, trail: [Place])?
    /// True from an unlock until a list has taken the keyboard focus or the person has selected a place.
    @ObservationIgnored private var listWantsFocus = true
    /// True from an unlock until the saved place was found among the projects and its rows were opened.
    @ObservationIgnored private var revealsSavedPlace = true

    init(settings: AppSettings, store: ProjectStore, browser: VaultBrowserModel) {
        self.settings = settings
        self.store = store
        self.browser = browser
        let saved = settings.placeTrail.map(Place.init(savedValue:))
        if let last = saved.last, let place = last, !saved.contains(where: { $0 == nil }) {
            self.place = place
            self.trail = saved.dropLast().compactMap { $0 }
        } else {
            self.place = .vault(.all)
            self.trail = []
        }
        if case .vault(let section) = place { browser.section = section }
    }

    // MARK: What is in front

    var front: Front {
        switch place {
        case .vault(let section):
            return .vault(section)
        case .projectsFailed:
            if case .failed(let error) = store.state { return .projectsFailed(error) }
            return .vault(browser.section)
        case .project, .environment, .folder:
            switch store.state {
            case .idle, .loading:
                return .pending
            case .failed(let error):
                return .projectsFailed(error)
            case .ready:
                // Until `reconcile` has moved the selection, a place that is gone shows what it falls back to.
                for candidate in [place] + trail.reversed() {
                    if let found = resolve(candidate) { return found }
                }
                return .vault(browser.section)
            }
        }
    }

    var frontProject: Project? {
        switch front {
        case .project(let project), .secrets(let project, _, _): project
        case .vault, .pending, .projectsFailed: nil
        }
    }

    /// The selected environment, the one of the selected folder, or the one selected on the project's page.
    var frontEnvironment: ProjectEnvironment? {
        switch front {
        case .secrets(_, let environment, _):
            return environment
        case .project(let project):
            guard case .environment(let id) = selectedPart(of: project) else { return nil }
            return project.listedEnvironments.first { $0.id == id }
        case .vault, .pending, .projectsFailed:
            return nil
        }
    }

    var frontFolder: ProjectFolder? {
        if case .secrets(_, _, let folder) = front { folder } else { nil }
    }

    /// The part that the project's list shows as selected. A part that has no row there, or no
    /// longer, gives way to General.
    func selectedPart(of project: Project) -> ProjectPart {
        switch part {
        case .general:
            return .general
        case .collaborators, .serviceAccounts:
            return project.listsAccessPages ? part : .general
        case .environment(let id):
            return project.listedEnvironments.contains(where: { $0.id == id }) ? part : .general
        }
    }

    private func resolve(_ place: Place) -> Front? {
        switch place {
        case .project(let id):
            return store.project(id).map(Front.project)
        case .environment(let id):
            guard let found = listedEnvironment(id) else { return nil }
            return .secrets(found.project, found.environment, nil)
        case .folder(let id, let environmentID):
            guard let found = listedEnvironment(environmentID),
                  let folder = found.environment.folders.first(where: { $0.id == id }) else { return nil }
            return .secrets(found.project, found.environment, folder)
        case .vault, .projectsFailed:
            return nil
        }
    }

    /// Nothing inside an archived project can be listed, so its environments aren't places.
    private func listedEnvironment(_ id: ProjectEnvironment.ID) -> (project: Project, environment: ProjectEnvironment)? {
        guard let found = store.environment(id), !found.project.isArchived else { return nil }
        return found
    }

    // MARK: Selecting

    /// Selects a place. `revealing` opens the sidebar's rows above it, for a selection that didn't
    /// come from a click on its row. `keepingQuery` leaves the search text as it is.
    func select(_ newPlace: Place, revealing: Bool = false, keepingQuery: Bool = false) {
        wanted = nil
        listWantsFocus = false
        move(to: newPlace, keepingQuery: keepingQuery)
        if revealing { reveal(place) }
    }

    /// Puts a page of a project's own list in front. A command of the menus does that before it
    /// opens a sheet whose result is a row of that page.
    func showPart(_ part: ProjectPart, of projectID: Project.ID) {
        select(.project(projectID), revealing: true)
        self.part = part
    }

    /// For a vault section whose row is gone: "All Items" takes the selection.
    func fallBackToAllItems() {
        move(to: .vault(.all), keepingQuery: false)
    }

    /// Puts an environment's secrets in front as the result of a command: "Show Secrets" in the
    /// project's list, or a secret that is selected from elsewhere. The list takes the keyboard,
    /// so that Return in one list leads to the arrow keys in the next.
    func showSecrets(of environmentID: ProjectEnvironment.ID) {
        select(.environment(environmentID), revealing: true)
        listWantsFocus = true
    }

    /// Call when the project list or its state changes. Keeps the selection on a row that exists.
    func reconcile() {
        switch store.state {
        case .idle, .loading:
            // The "Couldn’t load" row is gone while the projects load again.
            if place == .projectsFailed { leaveFailedPlace() }
        case .failed:
            if place.isInProject {
                wanted = (place, trail)
                move(to: .projectsFailed, keepingQuery: false)
            }
        case .ready:
            if place == .projectsFailed { leaveFailedPlace() }
            if place.isInProject {
                if let ancestors = ancestors(of: place) {
                    trail = ancestors
                } else {
                    let fallback = trail.reversed().first { resolve($0) != nil } ?? .vault(.all)
                    move(to: fallback, keepingQuery: false)
                }
            }
            if revealsSavedPlace { reveal(place) }
            revealsSavedPlace = false
            dropMissingRows()
        }
    }

    private func leaveFailedPlace() {
        let target = wanted
        wanted = nil
        move(to: target?.place ?? .vault(.all), knownTrail: target?.trail ?? [], keepingQuery: false)
    }

    /// `knownTrail` is for a place whose rows aren't loaded, so that it can't be looked up.
    private func move(to newPlace: Place, knownTrail: [Place] = [], keepingQuery: Bool) {
        guard newPlace != place else { return }
        place = newPlace
        trail = ancestors(of: newPlace) ?? knownTrail
        if case .vault(let section) = newPlace { browser.section = section }
        // A project opens on General.
        if case .project = newPlace { part = .general }
        save()
        onPlaceChange(keepingQuery)
    }

    /// The rows above a place, the project first. Nil when the place isn't in the loaded list.
    private func ancestors(of place: Place) -> [Place]? {
        switch resolve(place) {
        case .project?: []
        case .secrets(let project, _, nil)?: [.project(project.id)]
        case .secrets(let project, let environment, _?)?: [.project(project.id), .environment(environment.id)]
        case .vault?, .pending?, .projectsFailed?, nil: nil
        }
    }

    private func save() {
        if let saved = place.savedValue {
            settings.placeTrail = trail.compactMap(\.savedValue) + [saved]
        } else if place.isVault {
            settings.placeTrail = []
        }
        // "Couldn’t load" isn't a place to come back to. The one from before stays saved.
    }

    // MARK: Focus

    /// After an unlock the list in front takes the keyboard focus once it has loaded, so that ↓
    /// selects its first row. True once, for the list that asks first. Later the focus stays
    /// where the person put it: a list that loads must not take it from the sidebar.
    func takeListFocus() -> Bool {
        defer { listWantsFocus = false }
        return listWantsFocus
    }

    /// For a lock. The next unlock starts as the first one did: the focus goes to the list, and
    /// the rows above the saved place open.
    func sessionDidEnd() {
        listWantsFocus = true
        revealsSavedPlace = true
    }

    // MARK: Open rows

    /// A project that is the only one that isn't archived is open until the person says otherwise.
    private var openRows: Set<String> {
        if let rows = settings.openRows { return rows }
        let active = store.projects.filter { !$0.isArchived }
        guard active.count == 1, let key = Place.project(active[0].id).savedValue else { return [] }
        return [key]
    }

    /// Whether a project's or an environment's row shows its children.
    func isOpen(_ row: Place) -> Bool {
        guard let key = row.savedValue else { return false }
        return openRows.contains(key)
    }

    func setOpen(_ isOpen: Bool, _ row: Place) {
        guard let key = row.savedValue else { return }
        var rows = openRows
        if isOpen { rows.insert(key) } else { rows.remove(key) }
        if rows != settings.openRows { settings.openRows = rows }
    }

    func isExpanded(_ section: SidebarSection) -> Bool {
        settings.sectionExpansion[section.key] ?? section.isExpandedAtFirst
    }

    func setExpanded(_ isExpanded: Bool, _ section: SidebarSection) {
        guard isExpanded != self.isExpanded(section) else { return }
        settings.sectionExpansion[section.key] = isExpanded
    }

    /// Opens the section and the rows above a place, so that its row is on screen.
    func reveal(_ place: Place) {
        switch place {
        case .vault:
            setExpanded(true, .vault)
        case .projectsFailed:
            setExpanded(true, .projects(.personal))
        case .project, .environment, .folder:
            guard let ancestors = ancestors(of: place), let section = section(of: place) else { return }
            setExpanded(true, .projects(section))
            for row in ancestors { setOpen(true, row) }
        }
    }

    /// Whether the sidebar shows a row for a place in a project right now: the row exists, and its
    /// section and the rows above it are open.
    func isListed(_ place: Place) -> Bool {
        switch place {
        case .vault:
            return isExpanded(.vault)
        case .projectsFailed:
            if case .failed = store.state { return isExpanded(.projects(.personal)) }
            return false
        case .project, .environment, .folder:
            guard store.state == .ready, let ancestors = ancestors(of: place),
                  let section = section(of: place) else { return false }
            return isExpanded(.projects(section)) && ancestors.allSatisfy(isOpen)
        }
    }

    /// The sidebar section that lists the project of a place.
    private func section(of place: Place) -> ProjectSection.Kind? {
        let id: Project.ID? = switch resolve(place) {
        case .project(let project)?, .secrets(let project, _, _)?: project.id
        case .vault?, .pending?, .projectsFailed?, nil: nil
        }
        guard let id else { return nil }
        return ProjectSidebar.sections(of: store.projects).first { section in
            section.projects.contains { $0.id == id }
        }?.kind
    }

    /// Forgets the open rows of projects and environments that are gone.
    private func dropMissingRows() {
        guard let rows = settings.openRows else { return }
        var known = Set<String>()
        for project in store.projects {
            if let key = Place.project(project.id).savedValue { known.insert(key) }
            for environment in project.environments {
                if let key = Place.environment(environment.id).savedValue { known.insert(key) }
            }
        }
        let kept = rows.intersection(known)
        if kept != rows { settings.openRows = kept }
    }
}

extension Place {
    var isInProject: Bool {
        switch self {
        case .project, .environment, .folder: true
        case .vault, .projectsFailed: false
        }
    }
}

/// A section of the sidebar, for its open or closed state in preferences.
enum SidebarSection: Hashable {
    case vault
    case projects(ProjectSection.Kind)

    var key: String {
        switch self {
        case .vault: "vault"
        case .projects(.personal): "personal"
        case .projects(.organization(let id)): "organization:\(id)"
        case .projects(.shared): "shared"
        case .projects(.archived): "archived"
        }
    }

    /// "Archived" is closed until the person opens it.
    var isExpandedAtFirst: Bool {
        self != .projects(.archived)
    }
}
