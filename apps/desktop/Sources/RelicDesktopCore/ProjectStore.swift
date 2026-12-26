import Foundation
import Observation

/// Projects, environments, folders and secrets for the views. Holds names and metadata only, and only
/// while `VaultStore` is unlocked. A stored value lives in `values`, for 30 seconds at most.
@MainActor
@Observable
public final class ProjectStore {
    public enum LoadState: Equatable, Sendable {
        case idle
        case loading
        case ready
        case failed(VaultError)
    }

    /// The secrets of one environment.
    public struct Content: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        public internal(set) var secrets: [ProjectSecret] = []
        /// Secrets the app couldn't read. The list isn't complete when this isn't 0.
        public internal(set) var omitted = 0
        /// Of the project's rotation report. Separate from `state`: the list is usable without it.
        public internal(set) var rotationState: LoadState = .idle
    }

    public struct History: Equatable, Sendable {
        public enum State: Equatable, Sendable {
            case loading
            case loaded(SecretHistory)
            case failed(VaultError)
        }

        public let ref: SecretRef
        public internal(set) var state: State
    }

    public enum Organizations: Equatable, Sendable {
        case idle
        case loading
        case loaded([Organization])
        case failed(VaultError)
    }

    /// What `rotation status` says about a whole project.
    public struct ProjectRotation: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        /// Overdue first, the longest overdue on top. Then due soon, the nearest first.
        public internal(set) var due: [DueSecret] = []
        /// False when no environment and no secret of the project has a policy.
        public internal(set) var hasPolicies = false
    }

    /// Nil until the CLI answered, after it failed, and on a CLI that can't tell.
    public private(set) var account: Account?
    public private(set) var organizations: Organizations = .idle
    public private(set) var state: LoadState = .idle
    public private(set) var isRefreshing = false
    public private(set) var projects: [Project] = []
    /// Projects, environments and folders the app couldn't read.
    public private(set) var omitted = 0
    /// Only the environments that were opened.
    public private(set) var contents: [ProjectEnvironment.ID: Content] = [:]
    /// Only the projects whose report was asked for, by an environment or by `loadRotation`.
    public private(set) var rotations: [Project.ID: ProjectRotation] = [:]
    /// The versions of the secret whose history is open, without values.
    public private(set) var history: History?
    /// One change runs at a time, including the reload after it.
    public private(set) var isChanging = false
    public let values: SecretRevealer

    private enum PaidAction: Equatable {
        case create(name: String, OrganizationPlacement?)
        case unarchive(Project.ID)
    }

    private struct PriceQuote: Equatable {
        let action: PaidAction
        let price: String
    }

    /// A report keyed by environment ID. The CLI keys it by name, and a name can change afterwards.
    private struct RotationRows {
        var known: [ProjectEnvironment.ID: [SecretID: SecretRotation]] = [:]
        /// Environments that the project list doesn't have yet, by exact name.
        var unknown: [String: [SecretID: SecretRotation]] = [:]
    }

    /// Counts locks and ended sessions. A change that ends in another generation started before a lock.
    @ObservationIgnored private var generation = 0
    /// Every load takes a new ticket, and only the newest load of a thing may store its result.
    /// Tickets are never reused, so forgetting them on lock drops all late results.
    @ObservationIgnored private var lastTicket = 0
    @ObservationIgnored private var projectsTicket: Int?
    @ObservationIgnored private var contentTickets: [ProjectEnvironment.ID: Int] = [:]
    @ObservationIgnored private var rotationTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var historyTicket: Int?
    @ObservationIgnored private var accountTicket: Int?
    @ObservationIgnored private var organizationsTicket: Int?
    @ObservationIgnored private var rotationRows: [Project.ID: RotationRows] = [:]
    @ObservationIgnored private var quote: PriceQuote?
    @ObservationIgnored private let vault: VaultStore
    @ObservationIgnored private let makeClient: @MainActor () -> (any ProjectClient)?

    public init(
        vault: VaultStore,
        makeClient: @escaping @MainActor () -> (any ProjectClient)?,
        authenticator: any UserAuthenticating,
        clipboard: any SecretClipboard,
        timer: DelayTimer = .live,
        now: @escaping @MainActor () -> Date = Date.init
    ) {
        self.vault = vault
        self.makeClient = makeClient
        self.values = SecretRevealer(authenticator: authenticator, clipboard: clipboard, timer: timer, now: now)
        values.resolve = { [weak self] ref in
            guard let self else { throw VaultError.locked }
            let client = try self.unlockedClient()
            let address = try self.readableAddress(of: ref)
            self.vault.noteActivity()
            return (client, address)
        }
        values.endSession = { [vault] error in vault.endSession(error) }
        vault.onLock { [weak self] in self?.clear() }
    }

    // MARK: Looking up

    public func project(_ id: Project.ID) -> Project? {
        projects.first { $0.id == id }
    }

    public func environment(_ id: ProjectEnvironment.ID) -> (project: Project, environment: ProjectEnvironment)? {
        for project in projects {
            if let environment = project.environments.first(where: { $0.id == id }) { return (project, environment) }
        }
        return nil
    }

    // MARK: The person

    public func loadAccount() async {
        guard account == nil, accountTicket == nil else { return }
        await reloadAccount()
    }

    /// A failure isn't shown anywhere: the account is then nil.
    public func reloadAccount() async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        accountTicket = ticket
        do {
            let loaded = try await unlockedClient().account()
            guard ticket == accountTicket else { return }
            account = loaded
        } catch {
            guard ticket == accountTicket, ownFailure(error) != nil else { return }
            account = nil
        }
        accountTicket = nil
    }

    /// Loads the organizations unless they are loaded or on their way. Call again after a failure to retry.
    public func loadOrganizations() async {
        switch organizations {
        case .loading, .loaded: return
        case .idle, .failed: break
        }
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        organizationsTicket = ticket
        organizations = .loading
        do {
            let loaded = try await unlockedClient().listOrganizations()
            guard ticket == organizationsTicket else { return }
            organizations = .loaded(loaded)
        } catch {
            guard ticket == organizationsTicket, let error = ownFailure(error) else { return }
            organizations = .failed(error)
        }
    }

    // MARK: Loading

    /// Loads the projects unless they are loaded or on their way. Call again after a failure to retry.
    public func loadProjects() async {
        guard state != .ready, state != .loading else { return }
        await reloadProjects()
    }

    public func reloadProjects() async {
        await reloadTree { client in try await client.listProjects() }
    }

    /// Reloads one project in place. Falls back to all of them while they load or after they failed.
    private func reloadProject(_ id: Project.ID) async {
        guard state == .ready, !isRefreshing else {
            await reloadProjects()
            return
        }
        await reloadTree { [projects, omitted] client in
            var updated = projects
            let index = updated.firstIndex { $0.id == id }
            do {
                let project = try await client.loadProject(id)
                if let index { updated[index] = project } else { updated.append(project) }
            } catch VaultError.notFound(.project, _) {
                if let index { updated.remove(at: index) }
            }
            return ProjectTree(projects: updated, omitted: omitted)
        }
    }

    private func reloadTree(_ load: @MainActor (any ProjectClient) async throws -> ProjectTree) async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        projectsTicket = ticket
        if state != .ready { state = .loading }
        isRefreshing = true
        do {
            let tree = try await load(try unlockedClient())
            guard ticket == projectsTicket else { return }
            projects = tree.projects
            omitted = tree.omitted
            state = .ready
        } catch {
            guard ticket == projectsTicket, let error = ownFailure(error) else { return }
            projects = []
            omitted = 0
            state = .failed(error)
        }
        isRefreshing = false
        followProjects()
    }

    /// Loads an environment's secrets unless they are loaded or on their way, and the project's rotation
    /// report on the same terms.
    public func loadSecrets(in id: ProjectEnvironment.ID) async {
        switch contents[id]?.state {
        case .ready, .loading: return
        case .idle, .failed, nil: break
        }
        guard vault.isUnlocked, let projectID = environment(id)?.project.id else { return }
        await reloadList(of: id, with: needsRotation(ofProject: projectID) ? startRotation(ofProject: projectID) : nil)
    }

    /// Loads an environment's secrets and the project's rotation report again.
    public func reloadSecrets(in id: ProjectEnvironment.ID) async {
        guard vault.isUnlocked, let projectID = environment(id)?.project.id else { return }
        await reloadList(of: id, with: startRotation(ofProject: projectID))
    }

    /// `report` is on its way beside the list. A failed list doesn't wait for it before it shows.
    private func reloadList(of id: ProjectEnvironment.ID, with report: Task<Void, Never>?) async {
        let ticket = takeTicket()
        contentTickets[id] = ticket
        var content = contents[id] ?? Content()
        if content.state != .ready { content.state = .loading }
        content.isRefreshing = true
        contents[id] = content
        joinRotation(to: id)

        do {
            let list = try await unlockedClient().listSecrets(in: try environmentAddress(id))
            guard ticket == contentTickets[id] else { return }
            contents[id]?.secrets = list.secrets
            contents[id]?.omitted = list.omitted
            contents[id]?.state = .ready
        } catch {
            guard ticket == contentTickets[id], let error = ownFailure(error) else { return }
            contents[id] = Content(state: .failed(error))
        }
        joinRotation(to: id)
        hideMissingValue()
        guard contents[id]?.state == .ready else { return }
        await report?.value
        guard ticket == contentTickets[id] else { return }
        contents[id]?.isRefreshing = false
    }

    /// Loads a project's rotation report unless it is loaded or on its way.
    public func loadRotation(ofProject id: Project.ID) async {
        guard needsRotation(ofProject: id) else { return }
        await reloadRotation(ofProject: id)
    }

    public func reloadRotation(ofProject id: Project.ID) async {
        guard vault.isUnlocked, project(id)?.isArchived == false else { return }
        await startRotation(ofProject: id).value
    }

    private func needsRotation(ofProject id: Project.ID) -> Bool {
        switch rotations[id]?.state {
        case .ready, .loading: false
        case .idle, .failed, nil: true
        }
    }

    private func startRotation(ofProject id: Project.ID) -> Task<Void, Never> {
        let ticket = takeTicket()
        rotationTickets[id] = ticket
        if needsRotation(ofProject: id) { rotations[id, default: ProjectRotation()].state = .loading }
        followRotation(ofProject: id)
        let names = environmentIDs(ofProject: id)
        return Task {
            do {
                let report = try await self.unlockedClient().rotationReport(forProject: id)
                guard ticket == self.rotationTickets[id] else { return }
                // The report can be from before or after a rename that ended meanwhile.
                let ids = names.merging(self.environmentIDs(ofProject: id)) { _, new in new }
                var rows = RotationRows()
                for (name, secrets) in report.environments {
                    if let id = ids[name] { rows.known[id] = secrets } else { rows.unknown[name] = secrets }
                }
                self.rotationRows[id] = rows
                self.rotations[id]?.state = .ready
            } catch {
                guard ticket == self.rotationTickets[id], let error = self.ownFailure(error) else { return }
                self.rotationRows[id] = nil
                self.rotations[id]?.state = .failed(error)
            }
            self.followRotation(ofProject: id)
        }
    }

    private func environmentIDs(ofProject id: Project.ID) -> [String: ProjectEnvironment.ID] {
        Dictionary((project(id)?.environments ?? []).map { ($0.name.exact, $0.id) }) { first, _ in first }
    }

    /// Brings everything that shows a project's rotation up to date with its report and with the names
    /// in the project list.
    private func followRotation(ofProject id: Project.ID) {
        guard let project = project(id), var rotation = rotations[id] else { return }
        var rows = rotationRows[id] ?? RotationRows()
        for environment in project.environments {
            if let found = rows.unknown.removeValue(forKey: environment.name.exact) { rows.known[environment.id] = found }
        }
        if rotationRows[id] != nil { rotationRows[id] = rows }

        rotation.due = project.environments.flatMap { environment in
            (rows.known[environment.id] ?? [:]).compactMap { secret, state -> DueSecret? in
                guard state.status == .overdue || state.status == .dueSoon else { return nil }
                return DueSecret(ref: SecretRef(environmentID: environment.id, secret: secret), key: ListedName(secret.key),
                                 environment: environment.name, folder: secret.folder.map(ListedName.init), rotation: state)
            }
        }.sorted(by: DueSecret.isBefore)
        rotation.hasPolicies = project.environments.contains { environment in
            environment.rotateEveryDays != nil
                || rows.known[environment.id]?.values.contains { $0.rotateEveryDays != nil } == true
        }
        rotations[id] = rotation
        for environment in project.environments { joinRotation(to: environment.id) }
    }

    private func joinRotation(to id: ProjectEnvironment.ID) {
        guard var content = contents[id], let projectID = environment(id)?.project.id else { return }
        let rows = rotationRows[projectID]?.known[id] ?? [:]
        content.rotationState = rotations[projectID]?.state ?? .idle
        content.secrets = content.secrets.map { $0.with(rows[$0.id]) }
        contents[id] = content
    }

    /// Opens the version list of a secret. Works for a deleted secret whose key is known.
    public func loadHistory(of ref: SecretRef) async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        historyTicket = ticket
        if history?.ref != ref || history?.isLoaded != true { history = History(ref: ref, state: .loading) }
        let result: History.State
        do {
            result = .loaded(try await unlockedClient().history(of: try address(of: ref)))
        } catch {
            guard ticket == historyTicket, let error = ownFailure(error) else { return }
            result = .failed(error)
        }
        guard ticket == historyTicket else { return }
        history = History(ref: ref, state: result)
    }

    public func closeHistory() {
        historyTicket = nil
        history = nil
    }

    // MARK: Changing secrets

    /// Creates a secret, or replaces its value when `replacing` is true. Without it this throws
    /// `.replacementNotConfirmed` when the loaded list has the key, or when the CLI finds that someone
    /// added it meanwhile. An older CLI can't look: the result is then `.updated`, and the old value is
    /// in the history.
    @discardableResult
    public func setSecret(_ ref: SecretRef, to value: SecretValue, scope: SecretScope? = nil,
                          replacing: Bool = false) async throws -> SecretWriteResult {
        let address = try address(of: ref)
        guard let content = contents[ref.environmentID], content.state == .ready else {
            throw VaultError.invalidInput("Load this environment's secrets first.")
        }
        if !replacing {
            let name = ListedName(ref.secret.key)
            guard !content.secrets.contains(where: { $0.id == ref.secret }) else { throw VaultError.secretExists(name) }
            guard content.omitted == 0 else {
                throw VaultError.replacementNotConfirmed("Some secrets here couldn't be read, so \(name.display) may already exist.")
            }
        }
        return try await change { client in
            try await client.setSecret(address, to: value, scope: scope, replacing: replacing)
        } reload: { _ in
            await self.reloadSecret(ref)
        }
    }

    /// Changes a secret's scope without its value. Throws `.unsupportedCLI` on a CLI that can't.
    @discardableResult
    public func setScope(of ref: SecretRef, to scope: SecretScope) async throws -> Bool {
        let address = try address(of: ref)
        return try await change { client in
            try await client.setScope(scope, of: address)
        } reload: { _ in
            await self.reloadSecret(ref)
        }
    }

    public func deleteSecret(_ ref: SecretRef) async throws {
        let address = try address(of: ref)
        try await change { client in
            try await client.deleteSecret(address)
        } reload: { _ in
            await self.reloadSecret(ref)
        }
    }

    @discardableResult
    public func restoreSecret(_ ref: SecretRef, toVersion version: Int) async throws -> SecretRestoreResult {
        let address = try address(of: ref)
        return try await change { client in
            try await client.restoreSecret(address, toVersion: version)
        } reload: { _ in
            await self.reloadSecret(ref)
        }
    }

    /// Brings a deleted secret back with its newest value. Returns the version it restored.
    @discardableResult
    public func restoreDeletedSecret(_ ref: SecretRef) async throws -> Int {
        let address = try address(of: ref)
        return try await change { client in
            guard let newest = try await client.history(of: address).versions.compactMap(\.version).max() else {
                throw VaultError.notFound(.version, detail: "\(ListedName(ref.secret.key).display) has no version left to restore.")
            }
            _ = try await client.restoreSecret(address, toVersion: newest)
            return newest
        } reload: { _ in
            await self.reloadSecret(ref)
        }
    }

    /// Sets the secret's own rotation policy. Nil makes it follow its environment's.
    public func setRotationPolicy(of ref: SecretRef, everyDays days: Int?) async throws {
        let address = try address(of: ref)
        try await change { client in
            try await client.setRotationPolicy(.secret(address), everyDays: days)
        } reload: { _ in
            await self.reloadSecrets(in: ref.environmentID)
        }
    }

    // MARK: Changing environments and folders

    public func setRotationPolicy(ofEnvironment id: ProjectEnvironment.ID, everyDays days: Int?) async throws {
        let address = try environmentAddress(id)
        try await change { client in
            try await client.setRotationPolicy(.environment(address), everyDays: days)
        } reload: { _ in
            await self.reloadProject(address.projectID)
            await self.reloadOpenedSecrets(in: id)
        }
    }

    @discardableResult
    public func createEnvironment(named name: String, in projectID: Project.ID) async throws -> ProjectEnvironment.ID {
        try requireProject(projectID)
        return try await change { client in
            try await client.createEnvironment(named: name, inProject: projectID)
        } reload: { _ in
            await self.reloadProject(projectID)
        }
    }

    public func renameEnvironment(_ id: ProjectEnvironment.ID, to name: String) async throws {
        let projectID = try projectID(ofEnvironment: id)
        try await change { client in
            try await client.renameEnvironment(id, inProject: projectID, to: name)
        } reload: { _ in
            await self.reloadProject(projectID)
        }
    }

    public func deleteEnvironment(_ id: ProjectEnvironment.ID) async throws {
        let projectID = try projectID(ofEnvironment: id)
        try await change { client in
            try await client.deleteEnvironment(id, inProject: projectID)
        } reload: { _ in
            await self.reloadProject(projectID)
        }
    }

    @discardableResult
    public func createFolder(named name: String, in environmentID: ProjectEnvironment.ID) async throws -> ProjectFolder.ID {
        let projectID = try projectID(ofEnvironment: environmentID)
        return try await change { client in
            try await client.createFolder(named: name, inEnvironment: environmentID, project: projectID)
        } reload: { _ in
            await self.reloadProject(projectID)
        }
    }

    public func renameFolder(_ id: ProjectFolder.ID, in environmentID: ProjectEnvironment.ID, to name: String) async throws {
        let projectID = try projectID(ofEnvironment: environmentID)
        try await change { client in
            try await client.renameFolder(id, inEnvironment: environmentID, project: projectID, to: name)
        } reload: { _ in
            await self.reloadProject(projectID)
            // Secrets name their folder.
            await self.reloadOpenedSecrets(in: environmentID)
        }
    }

    public func deleteFolder(_ id: ProjectFolder.ID, in environmentID: ProjectEnvironment.ID) async throws {
        let projectID = try projectID(ofEnvironment: environmentID)
        try await change { client in
            try await client.deleteFolder(id, inEnvironment: environmentID, project: projectID)
        } reload: { _ in
            await self.reloadProject(projectID)
        }
    }

    // MARK: Changing projects

    /// Creates a project. When it costs money this throws `.paymentConfirmationNeeded(price:)` and creates
    /// nothing. After the person agreed, call it again with that price and otherwise the same arguments.
    /// Any other price counts as not confirmed. Needs the loaded project list, because creating isn't
    /// repeatable: after an unclear answer the list must be there again before a second try.
    @discardableResult
    public func createProject(named name: String, in organization: OrganizationPlacement? = nil,
                              confirmedPrice: String? = nil) async throws -> Project.ID {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard state == .ready else { throw VaultError.invalidInput("Load the projects first.") }
        return try await paidChange(.create(name: name, organization), confirmedPrice: confirmedPrice) { client, priceConfirmed in
            try await client.createProject(named: name, in: organization, priceConfirmed: priceConfirmed)
        } reload: { id in
            if let id { await self.reloadProject(id) } else { await self.reloadProjects() }
        }
    }

    /// Throws `.paymentConfirmationNeeded(price:)` and changes nothing when it costs money, as `createProject` does.
    public func unarchiveProject(_ id: Project.ID, confirmedPrice: String? = nil) async throws {
        try requireProject(id)
        try await paidChange(.unarchive(id), confirmedPrice: confirmedPrice) { client, priceConfirmed in
            try await client.unarchiveProject(id, priceConfirmed: priceConfirmed)
        } reload: { _ in
            await self.reloadProject(id)
        }
    }

    /// Runs a change that can cost money. A price counts as confirmed once, and only when it is the one
    /// that the CLI named last for the same action.
    private func paidChange<Output: Sendable>(
        _ action: PaidAction, confirmedPrice: String?,
        _ operation: @MainActor (any ProjectClient, _ priceConfirmed: Bool) async throws -> Output,
        reload: @MainActor (Output?) async -> Void
    ) async throws -> Output {
        let confirmed = confirmedPrice.map { PriceQuote(action: action, price: $0) }
        let priceConfirmed = confirmed != nil && confirmed == quote
        do {
            return try await change({ client in
                self.quote = nil
                return try await operation(client, priceConfirmed)
            }, reload: reload)
        } catch VaultError.paymentConfirmationNeeded(let price) {
            quote = PriceQuote(action: action, price: price)
            throw VaultError.paymentConfirmationNeeded(price: price)
        }
    }

    public func renameProject(_ id: Project.ID, to name: String) async throws {
        try await changeProject(id) { client in try await client.renameProject(id, to: name) }
    }

    /// `unarchiveProject` undoes this, on a CLI that has the command.
    public func archiveProject(_ id: Project.ID) async throws {
        try await changeProject(id) { client in try await client.archiveProject(id) }
    }

    /// There is no way back.
    public func moveProject(_ id: Project.ID, to organization: OrganizationPlacement) async throws {
        try await changeProject(id) { client in try await client.moveProject(id, to: organization) }
    }

    public func setOrganizationAccess(_ access: OrganizationAccess, of id: Project.ID) async throws {
        try await changeProject(id) { client in try await client.setOrganizationAccess(access, ofProject: id) }
    }

    private func changeProject(_ id: Project.ID,
                               _ operation: @MainActor (any ProjectClient) async throws -> Void) async throws {
        try requireProject(id)
        try await change(operation) { _ in await self.reloadProject(id) }
    }

    /// Runs one change, then reloads what it affects. `reload` gets the change's result, or nil when the
    /// change failed in a way that may have changed something or shows that the lists are out of date.
    private func change<Output: Sendable>(
        _ operation: @MainActor (any ProjectClient) async throws -> Output,
        reload: @MainActor (Output?) async -> Void
    ) async throws -> Output {
        let client = try unlockedClient()
        guard !isChanging else { throw VaultError.busy }
        // Stays set across a lock, so an unfinished change can't be sent again after the next unlock.
        isChanging = true
        defer { isChanging = false }
        vault.noteActivity()
        values.hide()
        let token = generation

        let result: Result<Output, VaultError>
        do {
            result = .success(try await operation(client))
        } catch {
            result = .failure(VaultStore.vaultError(from: error))
        }
        guard token == generation else {
            // What was loaded since the unlock may be from before the change.
            await reloadEverythingOpened()
            throw VaultError.locked
        }
        switch result {
        case .success(let output): await reload(output)
        case .failure(let error):
            if error.isAboutSession {
                vault.endSession(error)
                throw error
            }
            if error.leavesListsInDoubt { await reload(nil) }
        }
        // The caller may show names from the result or the error.
        guard token == generation else { throw VaultError.locked }
        return try result.get()
    }

    // MARK: After a change

    private func reloadSecret(_ ref: SecretRef) async {
        await reloadSecrets(in: ref.environmentID)
        if history?.ref == ref { await loadHistory(of: ref) }
    }

    /// The report is loaded again also when only the project's page shows it.
    private func reloadOpenedSecrets(in id: ProjectEnvironment.ID) async {
        if contents[id] != nil {
            await reloadSecrets(in: id)
        } else if let projectID = environment(id)?.project.id, rotations[projectID] != nil {
            await reloadRotation(ofProject: projectID)
        }
    }

    private func reloadEverythingOpened() async {
        guard state != .idle else { return }
        await reloadProjects()
        for id in rotations.keys { await reloadRotation(ofProject: id) }
        for id in contents.keys { await reloadList(of: id, with: nil) }
        if let ref = history?.ref { await loadHistory(of: ref) }
    }

    /// Drops what belongs to an environment or a project that is gone, and takes over new names.
    private func followProjects() {
        let known = Set(projects.flatMap(\.environments).map(\.id))
        contents = contents.filter { known.contains($0.key) }
        contentTickets = contentTickets.filter { known.contains($0.key) }
        let active = Set(projects.filter { !$0.isArchived }.map(\.id))
        rotations = rotations.filter { active.contains($0.key) }
        rotationRows = rotationRows.filter { active.contains($0.key) }
        rotationTickets = rotationTickets.filter { active.contains($0.key) }
        for id in rotations.keys { followRotation(ofProject: id) }
        if let ref = history?.ref, !known.contains(ref.environmentID) { closeHistory() }
        hideMissingValue()
    }

    /// Hides a shown value whose environment or secret is gone from the lists.
    private func hideMissingValue() {
        guard case .shown(let shown, _) = values.state else { return }
        guard environment(shown.ref.environmentID) != nil else { return values.hide() }
        // The history of a deleted secret can be shown, so only a current value needs its row.
        if case .value(let ref, _) = shown,
           contents[ref.environmentID]?.secrets.contains(where: { $0.id == ref.secret }) != true {
            values.hide()
        }
    }

    // MARK: Lock

    /// The failure for the thing that didn't load. Nil when it ended the session: this store is then
    /// cleared, and the caller must not write to it.
    private func ownFailure(_ error: any Error) -> VaultError? {
        let error = VaultStore.vaultError(from: error)
        guard error.isAboutSession else { return error }
        vault.endSession(error)
        return nil
    }

    /// Runs on every lock and when the session ends.
    private func clear() {
        generation += 1
        projectsTicket = nil
        contentTickets = [:]
        rotationTickets = [:]
        historyTicket = nil
        accountTicket = nil
        organizationsTicket = nil
        quote = nil
        account = nil
        organizations = .idle
        rotations = [:]
        rotationRows = [:]
        state = .idle
        isRefreshing = false
        projects = []
        omitted = 0
        contents = [:]
        history = nil
        values.lock()
    }

    // MARK: Addresses

    private func takeTicket() -> Int {
        lastTicket += 1
        return lastTicket
    }

    private func unlockedClient() throws(VaultError) -> any ProjectClient {
        guard vault.isUnlocked else { throw .locked }
        guard let client = makeClient() else {
            vault.endSession(.notConfigured)
            throw .notConfigured
        }
        return client
    }

    private func requireProject(_ id: Project.ID) throws(VaultError) {
        guard vault.isUnlocked else { throw .locked }
        guard project(id) != nil else { throw .notFound(.project, detail: nil) }
    }

    private func projectID(ofEnvironment id: ProjectEnvironment.ID) throws(VaultError) -> Project.ID {
        guard vault.isUnlocked else { throw .locked }
        guard let found = environment(id) else { throw .notFound(.environment, detail: nil) }
        return found.project.id
    }

    private func environmentAddress(_ id: ProjectEnvironment.ID) throws(VaultError) -> EnvironmentAddress {
        guard vault.isUnlocked else { throw .locked }
        guard let found = environment(id) else { throw .notFound(.environment, detail: nil) }
        return EnvironmentAddress(projectID: found.project.id, environment: found.environment.name.exact)
    }

    /// Refuses what the CLI would refuse after the prompt, so nobody authenticates for nothing.
    private func readableAddress(of ref: SecretRef) throws(VaultError) -> SecretAddress {
        let address = try address(of: ref)
        guard let found = environment(ref.environmentID) else { throw .notFound(.environment, detail: nil) }
        guard found.project.permissions.canReadValues else {
            throw .readOnly(detail: "Secrets can't be read while their project is archived.")
        }
        guard found.environment.isProtected != true else { throw .protectedEnvironment(detail: nil) }
        return address
    }

    private func address(of ref: SecretRef) throws(VaultError) -> SecretAddress {
        let environment = try environmentAddress(ref.environmentID)
        return SecretAddress(projectID: environment.projectID, environment: environment.environment,
                             folder: ref.secret.folder, key: ref.secret.key)
    }
}

private extension ProjectStore.History {
    var isLoaded: Bool {
        if case .loaded = state { true } else { false }
    }
}

private extension ProjectSecret {
    func with(_ rotation: SecretRotation?) -> ProjectSecret {
        var copy = self
        copy.rotation = rotation
        return copy
    }
}

private extension VaultError {
    /// The change may have been made, or something it needs is gone.
    var leavesListsInDoubt: Bool {
        switch self {
        case .outcomeUnknown, .timedOut, .outputTooLarge, .invalidOutput, .network, .notFound, .replacementNotConfirmed,
             .commandFailed(_, detail: nil):
            true
        default:
            false
        }
    }
}
