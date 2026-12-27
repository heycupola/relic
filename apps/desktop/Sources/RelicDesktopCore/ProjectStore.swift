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
    /// The plan's numbers for the account. Nil on the same terms as `account`.
    public private(set) var limits: PlanLimits?
    public private(set) var organizations: Organizations = .idle
    public private(set) var state: LoadState = .idle
    public private(set) var isRefreshing = false
    public private(set) var projects: [Project] = []
    /// Projects, environments and folders the app couldn't read.
    public private(set) var omitted = 0
    /// Projects of the person's organizations that they have no key for yet. Empty when the lookup failed.
    public private(set) var waitingProjects: [WaitingProject] = []
    /// Only the environments that were opened.
    public private(set) var contents: [ProjectEnvironment.ID: Content] = [:]
    /// Only the projects whose report was asked for, by an environment or by `loadRotation`.
    public private(set) var rotations: [Project.ID: ProjectRotation] = [:]
    /// The versions of the secret whose history is open, without values.
    public private(set) var history: History?
    /// Only the projects whose page was opened.
    public private(set) var people: [Project.ID: People] = [:]
    public private(set) var access: [Project.ID: Access] = [:]
    public private(set) var serviceAccounts: [Project.ID: ServiceAccounts] = [:]
    /// Only while a project's list of previews is open.
    public private(set) var previews: [Project.ID: Previews] = [:]
    public private(set) var allowedEmails = AllowedEmails()
    public private(set) var environmentShares = EnvironmentShares()
    /// One change runs at a time, including the reload after it.
    public private(set) var isChanging = false
    /// Where a change is that asks for Touch ID or the login password. Nil for any other change.
    public private(set) var guarded: GuardedStep?
    /// The share that `removeCollaborator` is removing. This and `rotating` survive a lock, because the
    /// command takes minutes and goes on. They hold IDs only.
    public private(set) var removing: (project: Project.ID, share: Collaborator.ID)?
    /// The project whose key `rotateKey` replaces.
    public private(set) var rotating: Project.ID?
    /// Set after an unlock when a removal or a rotation from before the lock didn't happen. It stays
    /// until `dismissUnfinished`. A lock before that takes it away with the lists, and the unlock
    /// after it looks the change up again.
    public private(set) var unfinished: UnfinishedChange?
    public let values: SecretRevealer

    private enum PaidAction: Equatable {
        case create(name: String, OrganizationPlacement?)
        case unarchive(Project.ID)
        /// `email` is its bytes, because `==` calls two spellings of one text equal.
        case addCollaborator(email: Data, role: CollaboratorRole?, Project.ID, ConsentAction?)
    }

    /// A removal or a rotation that ended in another generation without a confirmation.
    private enum Unconfirmed: Equatable {
        case removal(Collaborator.ID, Project.ID)
        case rotation(Project.ID)

        /// The question behind an answer that nobody has seen.
        init(_ change: UnfinishedChange) {
            switch change {
            case .removal(let collaborator, let project): self = .removal(collaborator.id, project)
            case .rotation(let project): self = .rotation(project)
            }
        }

        var project: Project.ID {
            switch self {
            case .removal(_, let project), .rotation(let project): project
            }
        }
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
    @ObservationIgnored private var waitingLookup: Task<[WaitingProject], Never>?
    @ObservationIgnored private var contentTickets: [ProjectEnvironment.ID: Int] = [:]
    @ObservationIgnored private var rotationTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var historyTicket: Int?
    @ObservationIgnored private var accountTicket: Int?
    @ObservationIgnored private var organizationsTicket: Int?
    @ObservationIgnored private var rotationRows: [Project.ID: RotationRows] = [:]
    @ObservationIgnored private var peopleTasks: [Project.ID: Task<Void, Never>] = [:]
    @ObservationIgnored private var peopleTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var accessTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var serviceAccountTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var previewTickets: [Project.ID: Int] = [:]
    @ObservationIgnored private var allowedEmailsTicket: Int?
    @ObservationIgnored private var environmentSharesTicket: Int?
    /// One for each project, for the access that ends next.
    @ObservationIgnored private var accessTimers: [Project.ID: DelayTimer.Cancel] = [:]
    @ObservationIgnored private var unconfirmed: [Unconfirmed] = []
    @ObservationIgnored private var quote: PriceQuote?
    @ObservationIgnored private let vault: VaultStore
    @ObservationIgnored private let makeClient: @MainActor () -> (any ProjectClient)?
    @ObservationIgnored private let authenticator: any UserAuthenticating
    @ObservationIgnored private let timer: DelayTimer
    @ObservationIgnored private let now: @MainActor () -> Date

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
        self.authenticator = authenticator
        self.timer = timer
        self.now = now
        self.values = SecretRevealer(authenticator: authenticator, clipboard: clipboard, timer: timer, now: now)
        values.resolve = { [weak self] ref in
            guard let self else { throw VaultError.locked }
            let client = try self.unlockedClient()
            let address = try self.readableAddress(of: ref)
            self.vault.noteActivity()
            return (client, address)
        }
        values.resolveField = { [vault] field in
            let target = try vault.readableField(field)
            vault.noteActivity()
            return target
        }
        values.fieldHasChanged = { [vault] field in await vault.reload(item: field.itemID) }
        values.endSession = { [vault] error in vault.endSession(error) }
        values.readWasRefused = { [weak self] ref in
            Task { await self?.reloadAccess(afterRefusalOf: ref) }
        }
        vault.isBusyElsewhere = { [weak self] in self?.isChanging ?? false }
        vault.itemsChanged = { [weak self] in self?.hideMissingValue() }
        vault.changeStarts = { [weak self] in self?.values.hide() }
        vault.projectName = { [weak self] id in self?.project(id)?.name }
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

    /// Loads the plan's numbers too. A failure isn't shown anywhere: what failed is then nil.
    public func reloadAccount() async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        accountTicket = ticket
        do {
            let client = try unlockedClient()
            async let numbers = LoadedPeople.result { try await client.limits(forProject: nil) }
            let person = await LoadedPeople.result { try await client.account() }
            guard ticket == accountTicket else { return }
            if let error = person.failure, ownFailure(error) == nil { return }
            let loaded = await numbers
            guard ticket == accountTicket else { return }
            if let error = loaded.failure, ownFailure(error) == nil { return }
            // In one turn: the account bar shows a sign from the numbers beside the account, and
            // one that came later would move what is there.
            account = person.value
            limits = loaded.value
        } catch {
            // Locked or without a client. The store is cleared then.
            return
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

    /// The projects that wait for access come with the others in one turn. They are a hint, so a lookup that
    /// fails only leaves them out.
    public func reloadProjects() async {
        await reloadTree { client in
            let lookup = Task { (try? await client.waitingProjects()) ?? [] }
            // An earlier reload that still runs has lost its turn, and so has its lookup.
            self.waitingLookup?.cancel()
            self.waitingLookup = lookup
            // Runs several commands, so it stops between them when nobody needs it any more.
            defer { lookup.cancel() }
            let tree = try await client.listProjects()
            return ProjectTree(projects: tree.projects, omitted: tree.omitted, waiting: await lookup.value)
        }
    }

    /// Reloads one project in place. Falls back to all of them while they load or after they failed.
    private func reloadProject(_ id: Project.ID) async {
        guard state == .ready, !isRefreshing else {
            await reloadProjects()
            return
        }
        await reloadTree { [projects, omitted, waitingProjects] client in
            var updated = projects
            let index = updated.firstIndex { $0.id == id }
            do {
                let project = try await client.loadProject(id)
                if let index { updated[index] = project } else { updated.append(project) }
            } catch VaultError.notFound(.project, _) {
                if let index { updated.remove(at: index) }
            }
            return ProjectTree(projects: updated, omitted: omitted, waiting: waitingProjects)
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
            // Somebody can give access between the two commands, or before one project is loaded again.
            let listed = Set(tree.projects.map(\.id))
            waitingProjects = tree.waiting.filter { !listed.contains($0.id) }
            state = .ready
        } catch {
            guard ticket == projectsTicket, let error = ownFailure(error) else { return }
            projects = []
            omitted = 0
            waitingProjects = []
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

    // MARK: People

    /// Loads the people of a project unless they are loaded or on their way. Call again after a failure
    /// to retry, also when only `waitingFailure` or `rotationFailure` is set.
    public func loadPeople(ofProject id: Project.ID) async {
        if let known = people[id], known.state != .idle {
            if known.state == .loading || known.isRefreshing { return }
            if known.state == .ready, known.waitingFailure == nil, known.rotationFailure == nil { return }
        }
        await reloadPeople(ofProject: id)
    }

    /// Returns when the newest load is back, so its caller never looks at a list from before the call.
    public func reloadPeople(ofProject id: Project.ID) async {
        guard vault.isUnlocked, let project = project(id), !project.isArchived else { return }
        let ticket = takeTicket()
        peopleTickets[id] = ticket
        var shown = people[id] ?? People()
        if shown.state != .ready { shown.state = .loading }
        shown.isRefreshing = true
        people[id] = shown

        var task = Task { await self.fetchPeople(of: project, ticket: ticket) }
        peopleTasks[id] = task
        await task.value
        while let newest = peopleTasks[id], newest != task {
            task = newest
            await task.value
        }
    }

    private func fetchPeople(of project: Project, ticket: Int) async {
        let id = project.id
        do {
            let loaded = try await LoadedPeople.load(project, with: try unlockedClient())
            guard ticket == peopleTickets[id] else { return }
            if let error = loaded.sessionFailure { throw error }
            // The project's seats go to its page. The store keeps the account's numbers.
            if let numbers = loaded.limits?.value {
                limits = PlanLimits(projects: numbers.projects, graceDaysRemaining: numbers.graceDaysRemaining)
            }
            people[id] = People(
                state: .ready, collaborators: loaded.list.collaborators, omitted: loaded.list.omitted,
                waiting: loaded.waiting.value ?? [], waitingFailure: loaded.waiting.failure,
                pendingRotation: loaded.rotation.value ?? nil, rotationFailure: loaded.rotation.failure,
                seats: loaded.limits?.value?.shares)
            judgeUnconfirmed(in: id)
        } catch {
            guard ticket == peopleTickets[id], let error = ownFailure(error) else { return }
            people[id] = People(state: .failed(error))
        }
    }

    /// Checks that the person can be added and finds their key. Adds nobody and asks nothing. An older CLI
    /// can't look: the review then has no fingerprint, and what is wrong shows when the person is added.
    public func reviewCollaborator(_ email: String, role: CollaboratorRole? = nil,
                                   in id: Project.ID) async throws -> CollaboratorReview {
        try requireProject(id)
        let sent = try ProjectArguments.email(email)
        _ = try ProjectArguments.addCollaborator(sent, role: role, projectID: id, priceConfirmed: false)
        let reviewed = try await look { client in
            try await client.reviewCollaborator(sent, role: role, inProject: id)
        } reload: {
            await self.reloadPeople(ofProject: id)
        }
        return CollaboratorReview(projectID: id, sentEmail: sent, role: role, reviewed: reviewed, generation: generation)
    }

    /// Gives the person the project key. When it costs money this throws `.paymentConfirmationNeeded` and
    /// adds nobody. Call it again with the same review and that price, as `createProject` says. Asks for
    /// Touch ID or the login password on both runs. `.reviewChanged` needs a new review, also after a lock.
    public func addCollaborator(_ review: CollaboratorReview, confirmedPrice: String? = nil) async throws {
        let id = review.projectID, email = review.sentEmail
        let project = try listedProject(id)
        guard review.generation == generation else { throw VaultError.reviewChanged }
        try await paidChange(
            .addCollaborator(email: Data(email.utf8), role: review.role, id, review.action), confirmedPrice: confirmedPrice,
            asking: AuthenticationReason.addCollaborator(review.reviewed?.email ?? email, to: project.name)
        ) { client, priceConfirmed in
            try await client.addCollaborator(email, role: review.role, toProject: id, priceConfirmed: priceConfirmed,
                                             reviewed: review.reviewed)
        } reload: { _ in
            await self.reloadPeople(ofProject: id)
        }
    }

    public func setRole(_ role: CollaboratorRole, of collaborator: Collaborator.ID, in id: Project.ID) async throws {
        try requireProject(id)
        try await change { client in
            try await client.setRole(role, ofCollaborator: collaborator, inProject: id)
        } reload: { _ in
            await self.reloadPeople(ofProject: id)
        }
    }

    /// Gives a waiting member the project key. Asks for Touch ID or the login password first.
    public func giveAccess(to member: WaitingMember.ID, in id: Project.ID) async throws {
        let project = try listedProject(id)
        guard let organization = project.organization else {
            throw VaultError.invalidInput("Only an organization's project has members who wait.")
        }
        _ = try ProjectArguments.giveAccess(to: member, projectID: id, organizationID: organization.id)
        try await change(reviewing: { client in
            try await client.reviewGiveAccess(to: member, inProject: id, ofOrganization: organization.id)
        }, asking: { reviewed in
            AuthenticationReason.giveAccess(to: reviewed?.projects.first?.members.first?.email ?? member, project: project.name)
        }, { client, reviewed in
            try await client.giveAccess(to: member, inProject: id, ofOrganization: organization.id, reviewed: reviewed)
        }, reload: { _ in
            await self.reloadPeople(ofProject: id)
        })
    }

    /// Replaces the project key, which can take minutes and goes on when the app locks. Returns whether
    /// the key was rotated. The server does both in one step, so after an unclear answer the list says
    /// what happened. `.outcomeUnknown` means that the list didn't load either.
    public func removeCollaborator(_ collaborator: Collaborator.ID, from id: Project.ID) async throws -> Bool {
        try requireProject(id)
        guard !isChanging else { throw VaultError.busy }
        removing = (id, collaborator)
        defer { removing = nil }
        do {
            return try await change(reloadingAlways: true) { client in
                try await client.removeCollaborator(collaborator, fromProject: id)
            } missed: {
                self.unconfirmed.append(.removal(collaborator, id))
            } reload: { _ in
                await self.reloadAfterNewKey(ofProject: id)
            }
        } catch let error as VaultError where error.leavesListsInDoubt {
            guard let people = people[id], people.state == .ready else { throw VaultError.outcomeUnknown }
            if people.collaborators.contains(where: { $0.id == collaborator }) { throw Self.known(error) }
            // The person can be in a row that the app couldn't read.
            guard people.omitted == 0 else { throw VaultError.outcomeUnknown }
            return true
        }
    }

    /// Replaces the key of a project that waits for it, on the terms of `removeCollaborator`.
    public func rotateKey(of id: Project.ID) async throws {
        try requireProject(id)
        guard !isChanging else { throw VaultError.busy }
        let wasPending = people[id]?.pendingRotation != nil
        rotating = id
        defer { rotating = nil }
        do {
            try await change(reloadingAlways: true) { client in
                try await client.rotateKey(ofProject: id)
            } missed: {
                if wasPending { self.unconfirmed.append(.rotation(id)) }
            } reload: { _ in
                await self.reloadAfterNewKey(ofProject: id)
            }
        } catch let error as VaultError where error.leavesListsInDoubt {
            guard wasPending, let people = people[id], people.state == .ready, people.rotationFailure == nil else {
                throw VaultError.outcomeUnknown
            }
            if people.pendingRotation != nil { throw Self.known(error) }
        }
    }

    /// Call when the person has seen `unfinished`.
    public func dismissUnfinished() {
        unfinished = nil
    }

    /// The list says that nothing happened, so the error must not say that it may have.
    private static func known(_ error: VaultError) -> VaultError {
        error == .outcomeUnknown
            ? .commandFailed(status: 1, detail: "The Relic CLI ended without an answer.") : error
    }

    /// A new key ends the grants of people outside of the project, and every secret is encrypted again.
    private func reloadAfterNewKey(ofProject id: Project.ID) async {
        await reloadPeople(ofProject: id)
        if access[id] != nil { await reloadAccess(ofProject: id) }
        for environment in project(id)?.environments ?? [] where contents[environment.id] != nil {
            await reloadList(of: environment.id, with: nil)
        }
    }

    /// Looks up what a lock hid. A person who is gone needs no word.
    private func judgeUnconfirmed(in id: Project.ID) {
        guard let people = people[id], people.state == .ready else { return }
        for change in unconfirmed where change.project == id {
            switch change {
            case .removal(let share, _):
                if let person = people.collaborators.first(where: { $0.id == share }) { unfinished = .removal(person, id) }
            case .rotation:
                guard people.rotationFailure == nil else { continue }
                if people.pendingRotation != nil { unfinished = .rotation(id) }
            }
            unconfirmed.removeAll { $0 == change }
        }
    }

    // MARK: Access

    /// Loads the requests and grants of a project unless they are loaded or on their way. Call again after
    /// a failure to retry.
    public func loadAccess(ofProject id: Project.ID) async {
        switch access[id]?.state {
        case .ready, .loading: return
        case .idle, .failed, nil: break
        }
        await reloadAccess(ofProject: id)
    }

    public func reloadAccess(ofProject id: Project.ID) async {
        guard vault.isUnlocked, let project = project(id), !project.isArchived else { return }
        // Whether somebody else could approve a request.
        async let others: Void = needsPeople(for: project) ? loadPeople(ofProject: id) : ()
        await fetchAccess(ofProject: id)
        await others
    }

    private func needsPeople(for project: Project) -> Bool {
        project.manages && project.organization == nil
    }

    private func fetchAccess(ofProject id: Project.ID) async {
        let ticket = takeTicket()
        accessTickets[id] = ticket
        var shown = access[id] ?? Access()
        if shown.state != .ready { shown.state = .loading }
        shown.isRefreshing = true
        access[id] = shown
        do {
            let list = try await unlockedClient().accessList(ofProject: id)
            guard ticket == accessTickets[id] else { return }
            access[id] = Access(state: .ready, requests: list.requests, omitted: list.omitted)
        } catch {
            guard ticket == accessTickets[id], let error = ownFailure(error) else { return }
            access[id] = Access(state: .failed(error))
        }
        dropEndedAccess(ofProject: id)
    }

    /// Drops what has ended, and comes back when the next one ends.
    private func dropEndedAccess(ofProject id: Project.ID) {
        accessTimers.removeValue(forKey: id)?()
        let time = now()
        access[id]?.requests.removeAll { $0.endsAt <= time }
        if let next = access[id]?.requests.map(\.endsAt).min() {
            // Never at once: a clock that is behind the timer's would make it fire over and over.
            accessTimers[id] = timer.start(max(1, next.timeIntervalSince(time))) { [weak self] in
                self?.dropEndedAccess(ofProject: id)
            }
        }
        hideMissingValue()
    }

    private func reloadAccess(afterRefusalOf ref: SecretRef) async {
        // An older CLI doesn't report protection, and the app shows nothing about it then.
        guard let found = environment(ref.environmentID), let isProtected = found.environment.isProtected else { return }
        if !isProtected { await reloadProject(found.project.id) }
        await reloadAccess(ofProject: found.project.id)
    }

    /// What waits, the oldest first, and what is granted, the first to end on top. A request waits for a
    /// fixed time, so the oldest is the one that ends first. Not every CLI says when one was made.
    public func accessRows(for id: ProjectEnvironment.ID) -> (waiting: [AccessRequest], grants: [AccessRequest]) {
        guard let found = environment(id) else { return ([], []) }
        let time = now()
        let rows = (access[found.project.id]?.requests ?? [])
            .filter { $0.isIn(found.environment) && $0.endsAt > time }
            .sorted { ($0.endsAt, $0.id) < ($1.endsAt, $1.id) }
        return (rows.filter { !$0.isGranted }, rows.filter(\.isGranted))
    }

    /// Requests that wait for this person's answer.
    public func waitingCount(for id: ProjectEnvironment.ID) -> Int {
        accessRows(for: id).waiting.count { !$0.isMine }
    }

    /// Whether the person can read a secret now. `loadAccess` has to run for a protected environment.
    public func readAccess(to ref: SecretRef) -> ReadAccess {
        guard let (project, environment) = environment(ref.environmentID) else {
            return .unknown(.notFound(.environment, detail: nil))
        }
        guard environment.isProtected == true else { return .open }
        guard let access = access[project.id] else { return .checking }
        switch access.state {
        case .idle, .loading: return .checking
        case .failed(let error): return .unknown(error)
        case .ready: break
        }
        let time = now()
        let own = access.requests.filter {
            $0.isMine && $0.isFromMember && $0.endsAt > time && $0.covers(ref.secret, in: environment)
        }
        if let grant = own.filter(\.isGranted).max(by: { $0.endsAt < $1.endsAt }) { return .granted(grant) }
        if let request = own.max(by: { $0.endsAt < $1.endsAt }) { return .requested(request) }
        guard needsPeople(for: project) else { return .none(alone: false) }
        guard let people = people[project.id] else { return .checking }
        switch people.state {
        case .idle, .loading: return .checking
        case .failed: return .none(alone: false)
        case .ready: return .none(alone: people.collaborators.isEmpty && people.omitted == 0)
        }
    }

    public func requestAccess(_ ask: AccessAsk) async throws {
        let address = try address(of: ask.secret)
        try await change(reloadingAlways: true) { client in
            _ = try await client.requestAccess(to: address, allKeys: ask.allKeys, for: ask.duration, reason: ask.reason)
        } reload: { _ in
            await self.reloadAccess(ofProject: address.projectID)
        }
    }

    /// Gives the person access without approval, for a reason that every owner gets. Asks for Touch ID or
    /// the login password first. Returns when the access ends.
    public func overrideProtection(_ ask: AccessAsk) async throws -> Date {
        let address = try address(of: ask.secret)
        guard let found = environment(ask.secret.environmentID) else { throw VaultError.notFound(.environment, detail: nil) }
        _ = try ProjectArguments.overrideProtection(of: address, allKeys: ask.allKeys, duration: ask.duration,
                                                    reason: ask.reason)
        let reason = AuthenticationReason.overrideProtection(of: found.environment.name, project: found.project.name)
        // The review names the folder by its ID too. One that the list doesn't have fails the review.
        let folderID = address.folder.flatMap { name in
            found.environment.folders.first { Array($0.name.exact.utf8) == Array(name.utf8) }?.id
        }
        return try await change(reviewing: { client in
            try await client.reviewOverride(of: address, environmentID: found.environment.id, folderID: folderID,
                                            allKeys: ask.allKeys, for: ask.duration, reason: ask.reason)
        }, asking: { _ in reason }, reloadingAlways: true) { client, reviewed in
            try await client.overrideProtection(of: address, allKeys: ask.allKeys, for: ask.duration,
                                                reason: ask.reason, reviewed: reviewed).endsAt
        } reload: { _ in
            await self.reloadAccess(ofProject: address.projectID)
        }
    }

    /// What approving a request gives, to whom and for how long. Approves nothing and asks nothing. Nil keeps
    /// the time that was asked for. Throws `.unsupportedCLI` on a CLI that only approves in Terminal.
    public func reviewAccess(_ id: AccessRequest.ID, in project: Project.ID,
                             for duration: AccessDuration? = nil) async throws -> AccessApproval {
        try requireProject(project)
        let shown = account?.id
        let request = try await look { client in
            let request = try await client.reviewAccess(id, for: duration)
            // The question names the project, and its list is loaded again afterwards.
            guard request.projectId == project else { throw VaultError.invalidOutput }
            // The CLI was signed in as somebody else meanwhile. The window then shows who that is.
            if let approver = request.approverId, let shown, approver != shown { throw VaultError.reviewChanged }
            return request
        } reload: {
            await self.reloadAccount()
            await self.reloadAccess(ofProject: project)
        }
        return AccessApproval(request, for: duration, generation: generation)
    }

    /// Asks for Touch ID or the login password, then approves exactly what the review says. Throws
    /// `.reviewChanged` when the request isn't the same any more, and for a review from before a lock.
    public func approveAccess(_ review: AccessApproval) async throws {
        let request = review.request
        try requireProject(request.projectId)
        guard review.generation == generation else { throw VaultError.reviewChanged }
        let reason = AuthenticationReason.approveAccess(of: request.requesterEmail, environment: request.environment,
                                                        project: request.projectName)
        try await change(asking: reason, reloadingAlways: true) { client in
            _ = try await client.approveAccess(request, for: review.sentDuration)
        } reload: { _ in
            await self.reloadAccess(ofProject: request.projectId)
        }
    }

    public func denyAccess(_ id: AccessRequest.ID, in project: Project.ID) async throws {
        try requireProject(project)
        try await change(reloadingAlways: true) { client in
            try await client.denyAccess(id)
        } reload: { _ in
            await self.reloadAccess(ofProject: project)
        }
    }

    /// Withdraws the person's own request, or ends a grant.
    public func revokeAccess(_ id: AccessRequest.ID, in project: Project.ID) async throws {
        try requireProject(project)
        try await change(reloadingAlways: true) { client in
            try await client.revokeAccess(id)
        } reload: { _ in
            await self.reloadAccess(ofProject: project)
        }
    }

    /// Asks for Touch ID or the login password before it removes protection.
    public func setProtection(_ isProtected: Bool, of id: ProjectEnvironment.ID) async throws {
        let address = try environmentAddress(id)
        guard let found = environment(id) else { throw VaultError.notFound(.environment, detail: nil) }
        let reload: @MainActor (Void?) async -> Void = { _ in
            await self.reloadProject(address.projectID)
            await self.reloadAccess(ofProject: address.projectID)
        }
        guard !isProtected else {
            return try await change({ client in
                try await client.setProtection(true, of: address, reviewed: nil)
            }, reload: reload)
        }
        let reason = AuthenticationReason.removeProtection(from: found.environment.name, project: found.project.name)
        try await change(reviewing: { client in
            try await client.reviewUnprotection(of: address, id: id)
        }, asking: { _ in reason }, { client, reviewed in
            try await client.setProtection(false, of: address, reviewed: reviewed)
        }, reload: reload)
    }

    // MARK: Allowed emails

    /// Loads the emails that may find this account, without the rows from before: the list can have changed in
    /// Terminal or on another device. Call again after a failure to retry.
    public func loadAllowedEmails() async {
        guard vault.isUnlocked else { return }
        allowedEmails = AllowedEmails()
        await reloadAllowedEmails()
    }

    /// Keeps the rows until the new ones are here.
    public func reloadAllowedEmails() async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        allowedEmailsTicket = ticket
        if allowedEmails.state != .ready { allowedEmails.state = .loading }
        allowedEmails.isRefreshing = true
        do {
            let list = try await unlockedClient().allowedEmails()
            guard ticket == allowedEmailsTicket else { return }
            allowedEmails = AllowedEmails(state: .ready, emails: list.emails, omitted: list.omitted)
        } catch {
            guard ticket == allowedEmailsTicket, let error = ownFailure(error) else { return }
            allowedEmails = AllowedEmails(state: .failed(error))
        }
    }

    public func closeAllowedEmails() {
        allowedEmailsTicket = nil
        allowedEmails = AllowedEmails()
    }

    /// Nothing asks for the list again once it is closed, also not a change that answers after that.
    private func reloadOpenedAllowedEmails() async {
        if allowedEmails.state != .idle { await reloadAllowedEmails() }
    }

    /// Lets the account with this email find this one. Asks nothing, because it hands out no key and no value.
    /// The answer also comes when the list didn't load after it.
    public func allowEmail(_ email: String) async throws -> AllowedEmailAnswer {
        _ = try ProjectArguments.allowEmail(email)
        return try await change { client in
            try await client.allowEmail(email)
        } reload: { _ in
            await self.reloadOpenedAllowedEmails()
        }
    }

    public func disallowEmail(_ email: AllowedEmail.ID) async throws {
        try await change { client in
            try await client.disallowEmail(email)
        } reload: { _ in
            await self.reloadOpenedAllowedEmails()
        }
    }

    // MARK: Environment shares

    /// Loads the shares of the account and its own key, without the rows from before, as `loadAllowedEmails`
    /// does. Call again after a failure to retry.
    public func loadEnvironmentShares() async {
        guard vault.isUnlocked else { return }
        environmentShares = EnvironmentShares()
        await reloadEnvironmentShares()
    }

    /// Keeps the rows until the new ones are here.
    public func reloadEnvironmentShares() async {
        guard vault.isUnlocked else { return }
        let ticket = takeTicket()
        environmentSharesTicket = ticket
        if environmentShares.state != .ready { environmentShares.state = .loading }
        environmentShares.isRefreshing = true
        do {
            let list = try await unlockedClient().environmentShares()
            guard ticket == environmentSharesTicket else { return }
            environmentShares = EnvironmentShares(state: .ready, ownKey: list.ownKey, received: list.received,
                                                  sent: list.sent, omitted: list.omitted)
        } catch {
            guard ticket == environmentSharesTicket, let error = ownFailure(error) else { return }
            environmentShares = EnvironmentShares(state: .failed(error))
        }
    }

    public func closeEnvironmentShares() {
        environmentSharesTicket = nil
        environmentShares = EnvironmentShares()
    }

    /// Nothing asks for the list again once it is closed, as for the allowed emails.
    private func reloadOpenedEnvironmentShares() async {
        if environmentShares.state != .idle { await reloadEnvironmentShares() }
    }

    /// What sharing an environment hands over, and to whom. Shares nothing and asks nothing. Throws
    /// `.unsupportedCLI` on a CLI that shares only in Terminal.
    public func reviewEnvironmentShare(of id: ProjectEnvironment.ID,
                                       with email: String) async throws -> EnvironmentShareReview {
        let address = try environmentAddress(id)
        _ = try ProjectArguments.shareEnvironment(address, with: email, mode: .review)
        let share = try await lookAtShare { client in
            try await client.reviewEnvironmentShare(of: address, id: id, with: email)
        } reload: {
            await self.reloadProject(address.projectID)
        }
        return EnvironmentShareReview(share, sentEmail: email, generation: generation)
    }

    /// What a refresh of a sent share hands over now. The key can be another one than at the first time.
    public func reviewRefresh(of id: EnvironmentShare.ID) async throws -> EnvironmentShareReview {
        let share = try await lookAtShare { client in
            try await client.reviewShareRefresh(id)
        } reload: {
            await self.reloadOpenedEnvironmentShares()
        }
        return EnvironmentShareReview(share, sentEmail: nil, generation: generation)
    }

    private func lookAtShare(
        _ load: @MainActor (any ProjectClient) async throws -> ConsentAction.EnvironmentShare,
        reload: @MainActor () async -> Void
    ) async throws -> ConsentAction.EnvironmentShare {
        let shown = account?.id
        return try await look { client in
            let share = try await load(client)
            // The CLI was signed in as somebody else meanwhile. The window then shows who that is.
            if let shown, share.ownerId != shown { throw VaultError.reviewChanged }
            return share
        } reload: {
            await self.reloadAccount()
            await reload()
        }
    }

    /// Asks for Touch ID or the login password, then shares exactly what the review says. Throws
    /// `.reviewChanged` when that isn't the same any more, and for a review from before a lock.
    public func shareEnvironment(_ review: EnvironmentShareReview) async throws {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard review.generation == generation, case .environmentShare(let share) = review.action,
              let email = review.sentEmail
        else { throw VaultError.reviewChanged }
        let reason = AuthenticationReason.shareEnvironment(share.environment, of: share.projectName,
                                                           with: share.recipientEmail)
        try await change(asking: reason) { client in
            try await client.shareEnvironment(with: email, reviewed: share)
        } reload: { done in
            // The environment can be gone, renamed or protected by now.
            if done == nil { await self.reloadProject(share.projectId) }
            await self.reloadOpenedEnvironmentShares()
        }
    }

    /// Sends the current values to the recipient of a share. Asks and refuses as `shareEnvironment` does.
    public func refreshShare(_ review: EnvironmentShareReview) async throws {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard review.generation == generation, case .environmentRefresh(let share) = review.action
        else { throw VaultError.reviewChanged }
        let reason = AuthenticationReason.refreshShare(of: share.environment, of: share.projectName,
                                                       with: share.recipientEmail)
        try await change(asking: reason) { client in
            try await client.refreshShare(reviewed: share)
        } reload: { _ in
            await self.reloadOpenedEnvironmentShares()
        }
    }

    /// Ends a share that the person made, or leaves one that they got. Asks nothing, because it only takes
    /// access away.
    public func revokeShare(_ id: EnvironmentShare.ID) async throws {
        try await change { client in
            try await client.revokeShare(id)
        } reload: { _ in
            await self.reloadOpenedEnvironmentShares()
        }
    }

    // MARK: Service accounts

    /// Loads the service accounts of a project unless they are loaded or on their way. Call again after a
    /// failure to retry.
    public func loadServiceAccounts(ofProject id: Project.ID) async {
        switch serviceAccounts[id]?.state {
        case .ready, .loading: return
        case .idle, .failed, nil: break
        }
        await reloadServiceAccounts(ofProject: id)
    }

    public func reloadServiceAccounts(ofProject id: Project.ID) async {
        guard vault.isUnlocked, project(id)?.isArchived == false else { return }
        let ticket = takeTicket()
        serviceAccountTickets[id] = ticket
        var shown = serviceAccounts[id] ?? ServiceAccounts()
        if shown.state != .ready { shown.state = .loading }
        shown.isRefreshing = true
        serviceAccounts[id] = shown
        do {
            let list = try await unlockedClient().serviceAccounts(ofProject: id)
            guard ticket == serviceAccountTickets[id] else { return }
            serviceAccounts[id] = ServiceAccounts(state: .ready, accounts: list.accounts, omitted: list.omitted)
        } catch {
            guard ticket == serviceAccountTickets[id], let error = ownFailure(error) else { return }
            serviceAccounts[id] = ServiceAccounts(state: .failed(error))
        }
    }

    /// Asks for Touch ID or the login password first. The result has the only copy of the token.
    public func createServiceAccount(_ new: NewServiceAccount, in id: Project.ID) async throws -> CreatedServiceAccount {
        let project = try listedProject(id)
        let validated = try new.validated()
        return try await change(asking: AuthenticationReason.createServiceAccount(for: project.name)) { client in
            try await client.createServiceAccount(validated, inProject: id)
        } reload: { _ in
            await self.reloadServiceAccounts(ofProject: id)
        }
    }

    public func revokeServiceAccount(_ account: ServiceAccount.ID, in id: Project.ID) async throws {
        try requireProject(id)
        try await change { client in
            try await client.revokeServiceAccount(account, inProject: id)
        } reload: { _ in
            await self.reloadServiceAccounts(ofProject: id)
        }
    }

    /// Puts a new token on the clipboard and clears it as any other value. No question: creating it asked.
    public func copyToken(_ token: SecretValue) {
        guard vault.isUnlocked else { return }
        vault.noteActivity()
        values.write(token)
    }

    // MARK: Previews

    /// Loads the person's previews in a project unless they are loaded or on their way. Call again after a
    /// failure to retry.
    public func loadPreviews(ofProject id: Project.ID) async {
        switch previews[id]?.state {
        case .ready, .loading: return
        case .idle, .failed, nil: break
        }
        await reloadPreviews(ofProject: id)
    }

    /// Keeps the rows until the new ones are here.
    public func reloadPreviews(ofProject id: Project.ID) async {
        guard vault.isUnlocked, project(id)?.isArchived == false else { return }
        let ticket = takeTicket()
        previewTickets[id] = ticket
        var shown = previews[id] ?? Previews()
        if shown.state != .ready { shown.state = .loading }
        shown.isRefreshing = true
        previews[id] = shown
        do {
            let list = try await unlockedClient().previews(ofProject: id)
            guard ticket == previewTickets[id] else { return }
            previews[id] = Previews(state: .ready, previews: list.previews, omitted: list.omitted)
        } catch {
            guard ticket == previewTickets[id], let error = ownFailure(error) else { return }
            previews[id] = Previews(state: .failed(error))
        }
    }

    /// The list can change in Terminal, so the next look at it loads it again.
    public func closePreviews(ofProject id: Project.ID) {
        previewTickets[id] = nil
        previews[id] = nil
    }

    /// Names secrets of the root of an environment, or of a folder, for `lifetime`. Asks nothing: it stores names,
    /// and only the person can run with it. After a failure the project and the secrets are loaded again, because
    /// something that the person chose can be gone.
    public func createPreview(named name: String, from id: ProjectEnvironment.ID, folder: ProjectFolder.ID? = nil,
                              keys: [String], lifetime: PreviewRules.Lifetime) async throws {
        let (_, found) = try listedPlace(id, folder: folder)
        let project = found.project
        guard !project.isShared, project.permissions.canChange else { throw VaultError.readOnly(detail: nil) }
        guard found.environment.isProtected != true else {
            throw VaultError.protectedEnvironment(detail: "A preview can’t take secrets from a protected environment.")
        }
        let draft = PreviewDraft(
            name: name, place: PlaceAddress(projectID: project.id, environment: found.environment.name.exact,
                                            folder: found.folder?.name.exact), keys: keys, lifetime: lifetime)
        _ = try ProjectArguments.createPreview(draft)
        try await change(reloadingAlways: true) { client in
            try await client.createPreview(draft)
        } reload: { done in
            if done == nil {
                await self.reloadProject(project.id)
                await self.reloadOpenedSecrets(in: id)
            }
            await self.reloadPreviews(ofProject: project.id)
        }
    }

    /// Asks nothing, because it only takes a name away.
    public func deletePreview(_ name: Preview.ID, in id: Project.ID) async throws {
        try requireProject(id)
        try await change { client in
            try await client.deletePreview(named: name, inProject: id)
        } reload: { _ in
            await self.reloadPreviews(ofProject: id)
        }
    }

    // MARK: Changing secrets

    /// Creates a secret, or replaces its value when `replacing` is true. Without it this throws
    /// `.replacementNotConfirmed` when the loaded list has the key, or when the CLI finds that someone
    /// added it meanwhile. An older CLI can't look: the result is then `.updated`, and the old value is
    /// in the history.
    @discardableResult
    public func setSecret(_ ref: SecretRef, to value: SecretValue, scope: SecretScope? = nil,
                          type: SecretValueType? = nil, replacing: Bool = false) async throws -> SecretWriteResult {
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
            try await client.setSecret(address, to: value, scope: scope, type: type, replacing: replacing)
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

    // MARK: Files

    /// What importing a file would do. The app gives the path to the CLI and never opens the file. Writes nothing.
    public func importPlan(of path: String, into id: ProjectEnvironment.ID,
                           folder: ProjectFolder.ID? = nil) async throws -> ImportPlan {
        let (place, _) = try listedPlace(id, folder: folder)
        _ = try ProjectArguments.importPlan(of: path, into: place)
        guard !isChanging else { throw VaultError.busy }
        return try await look { client in
            try await client.importPlan(of: path, into: place)
        } reload: {
            await self.reloadProject(place.projectID)
        }
    }

    /// Writes what `plan` says, with the person's choice for the secrets that exist. Throws `.reviewChanged` and
    /// writes nothing when the file or the environment gives another plan by now. After a failure a part can be
    /// in, so the secrets are always loaded again.
    public func importSecrets(from path: String, into id: ProjectEnvironment.ID, folder: ProjectFolder.ID? = nil,
                              plan: ImportPlan, existing: ExistingSecrets) async throws -> ImportResult {
        let (place, _) = try listedPlace(id, folder: folder)
        let choice = plan.conflicts.isEmpty ? nil : existing
        _ = try ProjectArguments.importSecrets(from: path, into: place, existing: choice)
        let token = generation
        return try await change(reloadingAlways: true) { client in
            // The CLI reads the file again for the write and can't tell what the person saw.
            guard try await client.importPlan(of: path, into: place) == plan else { throw VaultError.reviewChanged }
            // The app can have locked between the two runs.
            guard token == self.generation else { throw VaultError.locked }
            return try await client.importSecrets(from: path, into: place, existing: choice)
        } reload: { result in
            // A failure can mean that the environment or the folder is gone.
            if result == nil { await self.reloadProject(place.projectID) }
            await self.reloadSecrets(in: id)
        }
    }

    /// Writes every value of an environment or of a folder to a file. Asks for Touch ID or the login password
    /// first, every time. In a protected environment the CLI needs a grant and leaves the folders out.
    public func exportSecrets(of id: ProjectEnvironment.ID, folder: ProjectFolder.ID? = nil, as format: ExportFormat,
                              to path: String) async throws -> ExportReport {
        let (place, found) = try listedPlace(id, folder: folder)
        _ = try ProjectArguments.exportSecrets(of: place, as: format, to: path)
        guard found.project.permissions.canReadValues else {
            throw VaultError.readOnly(detail: "Secrets can't be read while their project is archived.")
        }
        let isOneLocation = folder != nil || found.environment.isProtected == true
        let locations = isOneLocation ? 1 : 1 + found.environment.folders.count
        let reason = AuthenticationReason.export(found.environment.name, folder: found.folder?.name, project: found.project.name)
        var stillThere = false
        do {
            return try await change(asking: reason) { client in
                try await client.exportSecrets(of: place, as: format, to: path, locations: locations)
            } reload: { done in
                guard done == nil else { return }
                await self.reloadProject(place.projectID)
                stillThere = self.environment(id) != nil
            }
        } catch VaultError.notFound(.environment, _) where stillThere {
            // CLI 0.16.1 takes only a name here.
            throw VaultError.unsupportedCLI
        }
    }

    // MARK: Timeline

    /// How the root of an environment, or a folder, differs from an earlier time. No value is read, so nobody is
    /// asked. Changes nothing.
    public func timeline(of id: ProjectEnvironment.ID, folder: ProjectFolder.ID? = nil,
                         at: Date) async throws -> TimelineComparison {
        let (place, project) = try placeAddress(id, folder: folder)
        _ = try ProjectArguments.timeline(of: place, at: at, now: now())
        guard !isChanging else { throw VaultError.busy }
        return try await look { client in
            try await client.timeline(of: place, at: at)
        } reload: {
            await self.reloadProject(project.id)
        }
    }

    /// Brings rows of `comparison` back as they were at its time, and returns how many. Throws `.reviewChanged`
    /// and restores nothing when the place compares otherwise by now. What is replaced stays in each secret's
    /// history, so nobody is asked.
    public func restoreTimeline(_ rowIDs: Set<TimelineRow.ID>, from comparison: TimelineComparison,
                                of id: ProjectEnvironment.ID, folder: ProjectFolder.ID? = nil) async throws -> Int {
        let (place, project) = try placeAddress(id, folder: folder)
        guard project.permissions.canChange, comparison.canRestore else { throw VaultError.readOnly(detail: nil) }
        let rows = comparison.rows.filter { rowIDs.contains($0.id) }
        guard rows.count == rowIDs.count, rows.allSatisfy(\.isRestorable) else {
            throw VaultError.invalidInput("One of these secrets can’t be restored here.")
        }
        // Also refuses none and too many.
        _ = try ProjectArguments.restoreTimeline(rows.map(\.key.exact), of: place, at: comparison.at, now: now())
        let token = generation
        return try await change(reloadingAlways: true) { client in
            // The CLI compares again for the restore and can't tell what the person saw.
            guard try await client.timeline(of: place, at: comparison.at) == comparison else { throw VaultError.reviewChanged }
            // The app can have locked between the two runs.
            guard token == self.generation else { throw VaultError.locked }
            try await client.restoreTimeline(rows, of: place, at: comparison.at)
            return rows.count
        } reload: { restored in
            // A failure can mean that the environment or the folder is gone.
            if restored == nil { await self.reloadProject(project.id) }
            await self.reloadSecrets(in: id)
            if let ref = self.history?.ref, ref.environmentID == id { await self.loadHistory(of: ref) }
        }
    }

    private func placeAddress(_ id: ProjectEnvironment.ID,
                              folder: ProjectFolder.ID?) throws(VaultError) -> (PlaceAddress, Project) {
        let (_, found) = try listedPlace(id, folder: folder)
        return (PlaceAddress(projectID: found.project.id, environment: found.environment.name.exact,
                             folder: found.folder?.name.exact), found.project)
    }

    private func listedPlace(
        _ id: ProjectEnvironment.ID, folder folderID: ProjectFolder.ID?
    ) throws(VaultError) -> (EnvironmentPlace, (project: Project, environment: ProjectEnvironment, folder: ProjectFolder?)) {
        guard vault.isUnlocked else { throw .locked }
        guard let found = environment(id) else { throw .notFound(.environment, detail: nil) }
        let folder = found.environment.folders.first { $0.id == folderID }
        // Without its folder this would be another place.
        guard folderID == nil || folder != nil else { throw .notFound(.folder, detail: nil) }
        return (EnvironmentPlace(projectID: found.project.id, environmentID: id, folderID: folderID),
                (found.project, found.environment, folder))
    }

    // MARK: Comparing environments

    /// The secret names that only one of two environments of a project has. Both lists are loaded again, and
    /// `contents` stays as it is. No value is read, so nobody is asked. Changes nothing.
    public func compareSecrets(of id: ProjectEnvironment.ID,
                               with other: ProjectEnvironment.ID) async throws -> EnvironmentComparison {
        let base = try environmentAddress(id), compared = try environmentAddress(other)
        guard id != other else { throw VaultError.invalidInput("Choose two different environments.") }
        guard base.projectID == compared.projectID else {
            throw VaultError.invalidInput("Choose two environments of the same project.")
        }
        return try await look { client in
            async let baseList = client.listSecrets(in: base)
            async let otherList = client.listSecrets(in: compared)
            return EnvironmentComparison(base: try await baseList, other: try await otherList)
        } reload: {
            await self.reloadProject(base.projectID)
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
        _ action: PaidAction, confirmedPrice: String?, asking reason: String? = nil,
        _ operation: @MainActor (any ProjectClient, _ priceConfirmed: Bool) async throws -> Output,
        reload: @MainActor (Output?) async -> Void
    ) async throws -> Output {
        let confirmed = confirmedPrice.map { PriceQuote(action: action, price: $0) }
        let priceConfirmed = confirmed != nil && confirmed == quote
        do {
            return try await change(asking: reason) { client in
                // Not before: a cancelled question leaves the price confirmable.
                self.quote = nil
                return try await operation(client, priceConfirmed)
            } reload: { output in
                await reload(output)
            }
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

    /// Runs a command that changes nothing, for something that the person decides on next. It runs beside a
    /// change. `reload` runs when the error says that the lists are out of date. Throws `.locked` when the
    /// app locked meanwhile.
    private func look<Output: Sendable>(
        _ load: @MainActor (any ProjectClient) async throws -> Output, reload: @MainActor () async -> Void
    ) async throws -> Output {
        let client = try unlockedClient()
        guard !vault.isChangingSession else { throw VaultError.busy }
        vault.noteActivity()
        let token = generation
        let result: Result<Output, VaultError>
        do {
            result = .success(try await load(client))
        } catch {
            result = .failure(VaultStore.vaultError(from: error))
        }
        guard token == generation else { throw VaultError.locked }
        if let error = result.failure {
            if error.isAboutSession {
                vault.endSession(error)
                throw error
            }
            if error.saysListsAreOld { await reload() }
            guard token == generation else { throw VaultError.locked }
        }
        return try result.get()
    }

    private func change<Output: Sendable>(
        asking reason: String? = nil,
        reloadingAlways: Bool = false,
        _ operation: @MainActor (any ProjectClient) async throws -> Output,
        missed: @MainActor () -> Void = {},
        reload: @MainActor (Output?) async -> Void
    ) async throws -> Output {
        let noReview: (@MainActor (any ProjectClient) async throws -> Never?)? = nil
        return try await change(reviewing: noReview, asking: { _ in reason }, reloadingAlways: reloadingAlways, { client, _ in
            try await operation(client)
        }, missed: missed, reload: reload)
    }

    /// Runs one change, then reloads what it affects. `reload` gets the change's result, or nil when the
    /// change failed in a way that may have changed something or shows that the lists are out of date.
    /// With `reloadingAlways` it runs after every failure of the command. When `reason` gives a sentence
    /// the person has to authenticate first, every time. `missed` runs when the app locked meanwhile and the
    /// change wasn't confirmed. `review` runs before the question, and the sentence and the change get what it
    /// returned. That is nil on a CLI that needs no consent for this change.
    private func change<Review: Sendable, Output: Sendable>(
        reviewing review: (@MainActor (any ProjectClient) async throws -> Review?)?,
        asking reason: @MainActor (Review?) -> String?,
        reloadingAlways: Bool = false,
        _ operation: @MainActor (any ProjectClient, _ reviewed: Review?) async throws -> Output,
        missed: @MainActor () -> Void = {},
        reload: @MainActor (Output?) async -> Void
    ) async throws -> Output {
        let client = try unlockedClient()
        guard !isChanging, !vault.isChangingSession else { throw VaultError.busy }
        // Stays set across a lock, so an unfinished change can't be sent again after the next unlock.
        isChanging = true
        defer {
            isChanging = false
            guarded = nil
        }
        vault.noteActivity()
        values.hide()
        let token = generation
        var reviewed: Review?
        if let review {
            guarded = .checking
            reviewed = try await look(review) { await reload(nil) }
        }
        if let reason = reason(reviewed) {
            guarded = .authenticating
            try await authenticator.confirm(reason: reason)
            guard token == generation else { throw VaultError.locked }
            guarded = .running
            vault.noteActivity()
        }

        let result: Result<Output, VaultError>
        do {
            result = .success(try await operation(client, reviewed))
        } catch {
            result = .failure(VaultStore.vaultError(from: error))
        }
        guard token == generation else {
            if case .failure = result { missed() }
            // What was loaded since the unlock may be from before the change.
            await reloadEverythingOpened()
            loadPeopleOfUnconfirmed()
            throw VaultError.locked
        }
        switch result {
        case .success(let output): await reload(output)
        case .failure(let error):
            if error.isAboutSession {
                vault.endSession(error)
                throw error
            }
            if reloadingAlways || error.leavesListsInDoubt || error.saysListsAreOld { await reload(nil) }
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
        for id in people.keys { await reloadPeople(ofProject: id) }
        for id in access.keys { await reloadAccess(ofProject: id) }
        for id in serviceAccounts.keys { await reloadServiceAccounts(ofProject: id) }
        for id in previews.keys { await reloadPreviews(ofProject: id) }
        await reloadOpenedAllowedEmails()
        await reloadOpenedEnvironmentShares()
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
        people = people.filter { active.contains($0.key) }
        peopleTickets = peopleTickets.filter { active.contains($0.key) }
        peopleTasks = peopleTasks.filter { active.contains($0.key) }
        access = access.filter { active.contains($0.key) }
        accessTickets = accessTickets.filter { active.contains($0.key) }
        for (id, cancel) in accessTimers where !active.contains(id) {
            cancel()
            accessTimers[id] = nil
        }
        serviceAccounts = serviceAccounts.filter { active.contains($0.key) }
        serviceAccountTickets = serviceAccountTickets.filter { active.contains($0.key) }
        previews = previews.filter { active.contains($0.key) }
        previewTickets = previewTickets.filter { active.contains($0.key) }
        for id in rotations.keys { followRotation(ofProject: id) }
        if let ref = history?.ref, !known.contains(ref.environmentID) { closeHistory() }
        hideMissingValue()
        loadPeopleOfUnconfirmed()
    }

    /// A removal or a rotation that a lock left without an answer is judged by the people of its project.
    /// They are loaded for that also when nobody opens their page: a person who was not removed after all
    /// must not go unnoticed.
    private func loadPeopleOfUnconfirmed() {
        guard state == .ready, !unconfirmed.isEmpty else { return }
        let active = Set(projects.filter { !$0.isArchived }.map(\.id))
        // Nothing can be said about a project that is gone.
        unconfirmed.removeAll { !active.contains($0.project) }
        for id in Set(unconfirmed.map(\.project)) where people[id] == nil {
            Task { await loadPeople(ofProject: id) }
        }
    }

    /// Hides a shown value whose environment or secret is gone from the lists, or whose grant has ended, and
    /// a field whose item is gone or has another revision.
    private func hideMissingValue() {
        guard case .shown(let shown, _) = values.state else { return }
        if case .field(let field, _) = shown {
            if (try? vault.readableField(field)) == nil { values.hide() }
            return
        }
        guard let ref = shown.ref, environment(ref.environmentID) != nil else { return values.hide() }
        switch readAccess(to: ref) {
        case .open, .granted: break
        case .checking, .unknown, .none, .requested: return values.hide()
        }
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
        waitingLookup?.cancel()
        waitingLookup = nil
        contentTickets = [:]
        rotationTickets = [:]
        historyTicket = nil
        accountTicket = nil
        organizationsTicket = nil
        quote = nil
        account = nil
        limits = nil
        people = [:]
        peopleTickets = [:]
        peopleTasks = [:]
        access = [:]
        accessTickets = [:]
        for cancel in accessTimers.values { cancel() }
        accessTimers = [:]
        serviceAccounts = [:]
        serviceAccountTickets = [:]
        previews = [:]
        previewTickets = [:]
        allowedEmails = AllowedEmails()
        allowedEmailsTicket = nil
        environmentShares = EnvironmentShares()
        environmentSharesTicket = nil
        // Nobody has seen this one. It names a person, so it goes with the lists, and its question
        // stays: somebody who wasn't removed after all must not go unnoticed.
        if let unfinished {
            let change = Unconfirmed(unfinished)
            if !unconfirmed.contains(change) { unconfirmed.append(change) }
        }
        unfinished = nil
        guarded = nil
        organizations = .idle
        rotations = [:]
        rotationRows = [:]
        state = .idle
        isRefreshing = false
        projects = []
        omitted = 0
        waitingProjects = []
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

    private func listedProject(_ id: Project.ID) throws(VaultError) -> Project {
        try requireProject(id)
        guard let project = project(id) else { throw .notFound(.project, detail: nil) }
        return project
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
        switch readAccess(to: ref) {
        case .open, .granted: return address
        case .checking, .unknown, .none, .requested: throw .protectedEnvironment(detail: nil)
        }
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
