import Foundation
import Observation

/// UI state for the desktop client. Holds metadata only, and only while unlocked.
@MainActor
@Observable
public final class VaultStore {
    public enum Phase: Equatable, Sendable {
        case needsSetup(VaultError?)
        case locked(VaultError?)
        case authenticating
        case loading
        case ready
        case failed(VaultError)
    }

    public enum DetailState: Equatable, Sendable {
        case loading
        case loaded(VaultItemDetail)
        case failed(VaultError)
    }

    public enum SignInState: Equatable, Sendable {
        case idle
        case starting
        /// The page is open in the browser, and the person compares the code.
        case waiting(SignInCode)
        /// The CLI is signed in, and the list is asked. What was on screen stays until the list says what
        /// comes next, which is the master password more often than the lists.
        case finishing
        case failed(VaultError)
    }

    public private(set) var phase: Phase
    public private(set) var items: [VaultItem] = []
    /// Items of the vault list that the app couldn't read.
    public private(set) var omitted = 0
    /// Field names and links of the items that were opened, only while unlocked.
    public private(set) var details: [VaultItem.ID: DetailState] = [:]
    public private(set) var isUnlocked = false
    public private(set) var isRefreshing = false
    /// One change of the vault runs at a time, including the reload after it. Stays set across a lock, so
    /// an unfinished change can't be sent again after the next unlock.
    public private(set) var isSaving = false
    public private(set) var isUnlockingCLI = false
    public private(set) var isSigningOut = false
    /// Not `.idle` only while the phase is `.failed(.signedOut)`.
    public private(set) var signIn = SignInState.idle
    /// A request to another device for the account's key. Not `.idle` only while the CLI has nothing to open
    /// the keys with.
    public private(set) var deviceUnlock = SignInState.idle
    public private(set) var isCreatingPassword = false
    /// Opens the page of a sign-in or of a request to another device. Set by the app. Called once for each, when
    /// the code arrives.
    @ObservationIgnored public var openPage: @MainActor (URL) -> Void = { _ in }
    /// Where `link` or `resetMasterPassword` is. Nil when neither runs.
    public private(set) var guarded: GuardedStep?
    public private(set) var lastRefreshed: Date?
    /// Increments on every lock, and when the session ends, so views can discard drafts and transient state.
    public private(set) var lockCount = 0

    /// Counts refusals of a session step. `canOffer` reads it, so that a view asks again.
    private var refusals = 0
    /// A sign-out or a new master password is under way. Commands that need the session wait for it.
    private(set) var isChangingSession = false

    @ObservationIgnored private var signInTask: Task<Void, Never>?
    @ObservationIgnored private var deviceUnlockTask: Task<Void, Never>?
    /// Counts the locks alone. `generation` also moves when a reload finds the session as it was.
    @ObservationIgnored private var locks = 0
    @ObservationIgnored private var generation = 0
    /// Only the newest load of the list, and of one item's detail, may store its result.
    @ObservationIgnored private var lastTicket = 0
    @ObservationIgnored private var listTicket: Int?
    @ObservationIgnored private var detailTickets: [VaultItem.ID: Int] = [:]
    @ObservationIgnored private var lastActivity: Date
    @ObservationIgnored private let makeClient: @MainActor () -> (any VaultClient & SessionClient)?
    @ObservationIgnored private let authenticator: any UserAuthenticating
    @ObservationIgnored private let requiresAuthentication: @MainActor () -> Bool
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private var lockHandlers: [@MainActor () -> Void] = []
    /// Set by the project store: whether one of its changes runs, and the name of a listed project.
    @ObservationIgnored var isBusyElsewhere: @MainActor () -> Bool = { false }
    @ObservationIgnored var projectName: @MainActor (Project.ID) -> ListedName? = { _ in nil }
    /// Set by the project store. Runs when an item or its detail was replaced or is gone.
    @ObservationIgnored var itemsChanged: @MainActor () -> Void = {}
    /// Set by the project store. Runs when a change of the vault or of the session starts.
    @ObservationIgnored var changeStarts: @MainActor () -> Void = {}

    public static let authenticationReason = "unlock your Relic credential list"

    public init(
        makeClient: @escaping @MainActor () -> (any VaultClient & SessionClient)?,
        authenticator: any UserAuthenticating,
        requiresAuthentication: @escaping @MainActor () -> Bool,
        now: @escaping @MainActor () -> Date = Date.init
    ) {
        self.makeClient = makeClient
        self.authenticator = authenticator
        self.requiresAuthentication = requiresAuthentication
        self.now = now
        self.lastActivity = now()
        self.phase = makeClient() == nil ? .needsSetup(nil) : .locked(nil)
    }

    deinit {
        signInTask?.cancel()
        deviceUnlockTask?.cancel()
    }

    public var isConfigured: Bool { makeClient() != nil }

    public func unlock() async {
        if isUnlocked {
            await reload()
            return
        }
        guard makeClient() != nil else {
            phase = .needsSetup(nil)
            return
        }
        guard phase != .authenticating else { return }
        let token = generation
        if requiresAuthentication() {
            phase = .authenticating
            do {
                try await authenticator.authenticate(reason: Self.authenticationReason)
            } catch {
                guard token == generation else { return }
                phase = .locked(error as? VaultError ?? .authenticationFailed)
                return
            }
            guard token == generation else { return }
        }
        isUnlocked = true
        noteActivity()
        await reload()
    }

    public func reload() async {
        guard !isRefreshing else { return }
        // The list is loaded when the keys are there. Until then it can only fail again.
        if isCreatingPassword, case .failed(.noKeys) = phase { return }
        await loadList()
    }

    /// Loads the list also when a load is on its way: that one can be from before a change.
    private func loadList() async {
        guard isUnlocked else { return }
        guard let client = makeClient() else {
            endSession(.notConfigured)
            return
        }
        let ticket = takeTicket()
        listTicket = ticket
        // The code of a sign-in stays on screen while the list is asked, and so does the wait after it.
        if phase != .ready, signInTask == nil, deviceUnlockTask == nil { phase = .loading }
        isRefreshing = true
        do {
            let list = try await client.listItems()
            guard ticket == listTicket else { return }
            items = list.items
            omitted = list.omitted
            dropStaleDetails()
            lastRefreshed = now()
            phase = .ready
            cancelSignIn()
            cancelDeviceUnlock()
        } catch {
            guard ticket == listTicket else { return }
            let error = Self.vaultError(from: error)
            guard !error.isAboutSession else {
                endSession(error)
                return
            }
            items = []
            omitted = 0
            details = [:]
            detailTickets = [:]
            phase = .failed(error)
            cancelSignIn()
            cancelDeviceUnlock()
        }
        listTicket = nil
        isRefreshing = false
        itemsChanged()
    }

    /// Loads the field names and links of a listed item. Does nothing while they load, or when
    /// they are loaded for the listed revision or a newer one. Call again after a failure to retry.
    public func loadDetail(for id: VaultItem.ID) async {
        guard isUnlocked, let revision = currentRevision(of: id), let client = makeClient() else { return }
        if let state = details[id] {
            switch state {
            case .loading: return
            case .loaded(let detail): if detail.revision >= revision { return }
            case .failed: break
            }
        }
        details[id] = .loading
        itemsChanged()
        await fetchDetail(id, with: client)
    }

    private func fetchDetail(_ id: VaultItem.ID, with client: any VaultClient) async {
        let ticket = takeTicket()
        detailTickets[id] = ticket
        do {
            var detail = try await client.showItem(id)
            guard ticket == detailTickets[id] else { return }
            // A reload can bring a newer revision while the older one is on its way. Ask once more.
            if let latest = currentRevision(of: id), latest > detail.revision {
                detail = try await client.showItem(id)
                guard ticket == detailTickets[id] else { return }
            }
            finishDetail(id, .loaded(detail))
        } catch {
            guard ticket == detailTickets[id] else { return }
            finishDetail(id, .failed(Self.vaultError(from: error)))
        }
    }

    private func finishDetail(_ id: VaultItem.ID, _ state: DetailState) {
        if currentRevision(of: id) == nil {
            details.removeValue(forKey: id)
        } else {
            details[id] = state
        }
        itemsChanged()
    }

    /// Loads an item again that isn't what it was. The detail comes first: a list with a newer revision
    /// drops the old one, and the page would show its skeleton.
    func reload(item id: VaultItem.ID) async {
        if isUnlocked, details[id] != nil, let client = makeClient() { await fetchDetail(id, with: client) }
        await loadList()
    }

    /// The item's name and the client that reads the field. Throws before anybody is asked when the field
    /// isn't what the person looks at.
    func readableField(_ ref: VaultFieldRef) throws(VaultError) -> (client: any VaultClient, itemName: String) {
        let item = try listedItem(ref.itemID)
        guard item.revision <= ref.revision else { throw .reviewChanged }
        guard case .loaded(let detail)? = details[ref.itemID] else { throw .invalidInput("Load this item first.") }
        guard detail.revision == ref.revision else { throw .reviewChanged }
        guard detail.fields.contains(ref.field) else { throw .invalidInput("This item doesn’t have that field.") }
        guard let client = makeClient() else { throw .notConfigured }
        return (client, item.name)
    }

    private func currentRevision(of id: VaultItem.ID) -> Int? {
        items.first(where: { $0.id == id })?.revision
    }

    private func dropStaleDetails() {
        var revisions: [VaultItem.ID: Int] = [:]
        for item in items { revisions[item.id] = item.revision }
        var kept: [VaultItem.ID: DetailState] = [:]
        for (id, state) in details {
            guard let revision = revisions[id] else { continue }
            if case .loaded(let detail) = state, detail.revision < revision { continue }
            kept[id] = state
        }
        details = kept
        detailTickets = detailTickets.filter { revisions[$0.key] != nil }
    }

    /// Saves through the CLI, then refreshes the list. Returns the new item's ID. Throws `VaultError`
    /// for the form to show.
    @discardableResult
    public func add(_ credential: NewCredential) async throws -> VaultItem.ID {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isSaving, !isChangingSession else { throw VaultError.busy }
        let validated = try credential.validated()
        let token = generation
        isSaving = true
        defer { isSaving = false }
        changeStarts()
        let id: VaultItem.ID
        do {
            id = try await client.add(validated)
        } catch {
            let error = Self.vaultError(from: error)
            // The item may be there. The form says to look at the list, so the list has to be new.
            if error == .outcomeUnknown { await loadList() }
            throw error
        }
        if token == generation { noteActivity() }
        // After a lock and an unlock the list can be from before the item was there.
        await loadList()
        return id
    }

    // MARK: Changing an item

    /// Changes only what `change` names. Throws `.itemChanged` when the item is newer than the listed one.
    /// The list is loaded again before that, so the same call then overwrites the newer item.
    public func update(_ id: VaultItem.ID, with change: VaultItemChange) async throws {
        let item = try listedItem(id)
        var change = change
        if change.name == item.name { change.name = nil }
        var detail: VaultItemDetail?
        if case .loaded(let loaded)? = details[id] { detail = loaded }
        let validated = try change.validated(for: item.kind, having: detail?.fields)
        // The CLI refuses it too, with a command for Terminal. Here the item's page has "Unlink".
        if let field = item.kind?.fields.first(where: { field in
            validated.removed.contains(field.name) && detail?.links.contains { $0.field == field.name } == true
        }) {
            throw VaultError.invalidInput(
                "\(field.capitalizedNoun) that is linked can’t be removed. Unlink it on the item’s page first.")
        }
        try await changeItem(id) { client in
            try await client.update(validated, of: id, ifRevision: item.revision)
        }
    }

    public func delete(_ id: VaultItem.ID) async throws {
        _ = try listedItem(id)
        try await changeItem(id, removes: true) { client in try await client.delete(id) }
    }

    /// Nil removes the date.
    public func setExpiry(_ date: Date?, of id: VaultItem.ID) async throws {
        _ = try listedItem(id)
        try await changeItem(id) { client in try await client.setExpiry(date, of: id) }
    }

    /// Asks for Touch ID or the login password first: from then on `relic run --personal` prints the field
    /// without a question. A newer CLI refuses before the question, so `.linkWouldReplace` can come first.
    public func link(_ id: VaultItem.ID, as link: NewVaultLink) async throws {
        let item = try listedItem(id)
        // Before the question, so nobody authenticates for something that can't be sent.
        _ = try VaultArguments.link(link, of: id)
        let reason = AuthenticationReason.link(item.name, to: projectName(link.projectID))
        try await changeItem(id, reviewing: { client in
            try await client.reviewLink(link, of: id)
        }, asking: reason) { client, reviewed in
            try await client.link(link, of: id, reviewed: reviewed)
        }
    }

    public func unlink(_ link: VaultLink, of id: VaultItem.ID) async throws {
        _ = try listedItem(id)
        try await changeItem(id) { client in try await client.unlink(link, of: id) }
    }

    private func listedItem(_ id: VaultItem.ID) throws(VaultError) -> VaultItem {
        guard isUnlocked else { throw .locked }
        guard let item = items.first(where: { $0.id == id }) else { throw .notFound(.item, detail: nil) }
        return item
    }

    private func changeItem(_ id: VaultItem.ID, removes: Bool = false,
                            _ operation: @MainActor (any VaultClient) async throws -> Void) async throws {
        let noReview: (@MainActor (any VaultClient) async throws -> Never?)? = nil
        try await changeItem(id, reviewing: noReview, asking: nil, removes: removes) { client, _ in
            try await operation(client)
        }
    }

    /// `review` runs before the question and changes nothing. The change gets what it returned, which is nil
    /// on a CLI that needs no consent for it.
    private func changeItem<Review: Sendable>(
        _ id: VaultItem.ID, reviewing review: (@MainActor (any VaultClient) async throws -> Review?)?,
        asking reason: String?, removes: Bool = false,
        _ operation: @MainActor (any VaultClient, _ reviewed: Review?) async throws -> Void
    ) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isSaving, !isChangingSession else { throw VaultError.busy }
        let token = generation
        isSaving = true
        defer {
            isSaving = false
            guarded = nil
        }
        noteActivity()
        changeStarts()
        var reviewed: Review?
        if let review {
            guarded = .checking
            do {
                reviewed = try await review(client)
            } catch {
                let error = Self.vaultError(from: error)
                guard token == generation else { throw VaultError.locked }
                if error.isAboutSession { endSession(error) } else if error.saysListsAreOld { await reload(item: id) }
                guard error.isAboutSession || token == generation else { throw VaultError.locked }
                throw error
            }
            guard token == generation else { throw VaultError.locked }
        }
        if let reason {
            guarded = .authenticating
            try await authenticator.confirm(reason: reason)
            guard token == generation else { throw VaultError.locked }
            guarded = .running
            noteActivity()
        }

        var failure: VaultError?
        do {
            try await operation(client, reviewed)
        } catch {
            failure = Self.vaultError(from: error)
        }
        guard token == generation else {
            // What was loaded since the unlock may be from before the change.
            await loadList()
            throw VaultError.locked
        }
        if let failure, failure.isAboutSession {
            endSession(failure)
            throw failure
        }
        if failure == nil || failure?.saysListsAreOld == true || failure?.leavesListsInDoubt == true {
            // Only the detail has the links.
            if removes { await loadList() } else { await reload(item: id) }
        }
        if let failure { throw failure }
        guard token == generation else { throw VaultError.locked }
    }

    // MARK: The CLI's session

    /// Whether the trusted CLI can do the step from here. When not, the person does it in Terminal.
    public func canOffer(_ step: SessionStep) -> Bool {
        _ = refusals
        return makeClient()?.canOffer(step) ?? false
    }

    /// Only from `.failed(.signedOut)`, and only when the CLI can do it. Loads the list when the CLI is
    /// signed in.
    public func startSignIn() {
        guard isUnlocked, case .failed(.signedOut) = phase, signInTask == nil,
              let client = makeClient(), client.canOffer(.signIn) else { return }
        noteActivity()
        signIn = .starting
        let codes = client.signIn()
        signInTask = Task { [weak self] in
            var failure: VaultError?
            do {
                for try await code in codes { self?.showSignInCode(code) }
            } catch {
                failure = Self.vaultError(from: error)
            }
            await self?.finishSignIn(failure)
        }
    }

    /// Ends the CLI's process, and forgets the last failure.
    public func cancelSignIn() {
        signInTask?.cancel()
        signInTask = nil
        signIn = .idle
    }

    private func showSignInCode(_ code: SignInCode) {
        guard !Task.isCancelled, signIn == .starting else { return }
        signIn = .waiting(code)
        // The person is in the browser from here on.
        noteActivity()
        openPage(code.page)
    }

    private func finishSignIn(_ failure: VaultError?) async {
        // A cancelled task reads the end of the codes as well.
        guard !Task.isCancelled else { return }
        if let failure {
            signInTask = nil
            signIn = .failed(failure)
            if failure == .unsupportedCLI { refusals += 1 }
            return
        }
        // The task stays set until the list has answered, so the phase isn't `.loading` meanwhile.
        signIn = .finishing
        noteActivity()
        // Also when a load is on its way: that one can be from before the sign-in.
        await loadList()
        // The list has ended the sign-in, unless it found no session or a newer load took its place.
        if signIn == .finishing { cancelSignIn() }
    }

    /// Asks another device to unlock the CLI. Only while the CLI has nothing that opens the account's keys, and
    /// only when it can do it. Loads the list when the CLI has the key.
    public func startDeviceUnlock() {
        guard isUnlocked, Self.needsUnlock(phase), deviceUnlockTask == nil, !isUnlockingCLI, !isChangingSession,
              let client = makeClient(), client.canOffer(.unlockWithDevice) else { return }
        noteActivity()
        deviceUnlock = .starting
        let codes = client.unlockWithDevice()
        deviceUnlockTask = Task { [weak self] in
            var failure: VaultError?
            do {
                for try await code in codes { self?.showDeviceCode(code) }
            } catch {
                failure = Self.vaultError(from: error)
            }
            await self?.finishDeviceUnlock(failure)
        }
    }

    /// Ends the CLI's process, which withdraws the request, and forgets the last failure.
    public func cancelDeviceUnlock() {
        deviceUnlockTask?.cancel()
        deviceUnlockTask = nil
        deviceUnlock = .idle
    }

    private static func needsUnlock(_ phase: Phase) -> Bool {
        switch phase {
        case .failed(.cliLocked), .failed(.passwordIncorrect): true
        default: false
        }
    }

    private func showDeviceCode(_ code: SignInCode) {
        guard !Task.isCancelled, deviceUnlock == .starting else { return }
        deviceUnlock = .waiting(code)
        noteActivity()
        openPage(code.page)
    }

    private func finishDeviceUnlock(_ failure: VaultError?) async {
        // A cancelled task reads the end of the codes as well.
        guard !Task.isCancelled else { return }
        if let failure {
            deviceUnlockTask = nil
            deviceUnlock = .failed(failure)
            if failure == .unsupportedCLI { refusals += 1 }
            if failure.isAboutSession { endSession(failure) }
            return
        }
        // As after a sign-in: the task stays set until the list has answered.
        deviceUnlock = .finishing
        noteActivity()
        await loadList()
        if deviceUnlock == .finishing { cancelDeviceUnlock() }
    }

    /// Creates the account's keys with its first master password. Only from `.failed(.noKeys)`. Load
    /// everything again when it returns. `.invalidInput` is the CLI's sentence about the password and leaves
    /// the app as it is.
    public func createMasterPassword(_ password: SecretValue) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard case .failed(.noKeys) = phase, !isUnlockingCLI, !isSaving, !isChangingSession, !isBusyElsewhere()
        else { throw VaultError.busy }
        let token = locks
        isCreatingPassword = true
        isChangingSession = true
        defer {
            isCreatingPassword = false
            isChangingSession = false
        }
        noteActivity()
        var failure: VaultError?
        do {
            try await client.createPassword(password)
        } catch {
            failure = Self.vaultError(from: error)
        }
        if failure == .unsupportedCLI { refusals += 1 }
        guard token == locks else {
            // The list that was loaded since the lock found no keys.
            await loadList()
            throw VaultError.locked
        }
        switch failure {
        case .invalidInput, .unsupportedCLI: break
        case let error? where error.isAboutSession: endSession(error)
        // Also after another failure: the keys may exist by now.
        default: await loadList()
        }
        guard token == locks else { throw VaultError.locked }
        if let failure { throw failure }
    }

    /// Gives the CLI the master password. Load everything again when it returns. A wrong password throws
    /// `.typedPasswordIncorrect` and leaves the app as it is.
    public func unlockCLI(with password: SecretValue) async throws {
        try await unlockCLI { try await $0.unlock(with: password) }
    }

    /// Gives the CLI the account's key with the recovery code. Load everything again when it returns. A code
    /// that doesn't open the account throws `.recoveryCodeInvalid` or `.recoveryCodeWrong`.
    public func unlockCLI(withRecoveryCode code: SecretValue) async throws {
        try await unlockCLI { try await $0.unlock(withRecoveryCode: code) }
    }

    private func unlockCLI(_ unlock: @MainActor (any SessionClient) async throws -> Void) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isUnlockingCLI, !isChangingSession else { throw VaultError.busy }
        let token = generation
        isUnlockingCLI = true
        defer { isUnlockingCLI = false }
        noteActivity()
        do {
            try await unlock(client)
        } catch {
            let error = Self.vaultError(from: error)
            if error == .unsupportedCLI { refusals += 1 }
            guard token == generation else { throw VaultError.locked }
            if error.isAboutSession { endSession(error) }
            throw error
        }
        guard token == generation else {
            // The list that was loaded since the lock found the CLI locked.
            await loadList()
            throw VaultError.locked
        }
    }

    /// Makes the CLI forget its session and the stored master password, in Terminal too. The session has
    /// ended when it returns.
    public func signOut() async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isUnlockingCLI, !isSaving, !isChangingSession, !isBusyElsewhere() else { throw VaultError.busy }
        isSigningOut = true
        isChangingSession = true
        defer {
            isSigningOut = false
            isChangingSession = false
        }
        noteActivity()
        changeStarts()
        do {
            try await client.signOut()
        } catch {
            let error = Self.vaultError(from: error)
            if case .signedOut = error {
                endSession(.signedOut(detail: nil))
                return
            }
            if error.isAboutSession {
                endSession(error)
            } else if error.leavesListsInDoubt {
                await loadList()
                // The list says whether it worked.
                if case .failed(.signedOut) = phase { return }
            }
            throw error
        }
        endSession(.signedOut(detail: nil))
    }

    /// Throws `.typedPasswordIncorrect` for a wrong current password and `.invalidInput` for a new one that
    /// the CLI refuses. Any other failure can leave the CLI locked, and the list shows it.
    public func changeMasterPassword(from current: SecretValue, to new: SecretValue) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isUnlockingCLI, !isSaving, !isChangingSession, !isBusyElsewhere() else { throw VaultError.busy }
        let token = generation
        isSaving = true
        isChangingSession = true
        defer {
            isSaving = false
            isChangingSession = false
        }
        noteActivity()
        changeStarts()
        do {
            try await client.changePassword(from: current, to: new)
        } catch {
            let error = Self.vaultError(from: error)
            let wasLocked = token != generation
            if error.isAboutSession, !wasLocked {
                endSession(error)
                throw error
            }
            switch error {
            case .invalidInput, .typedPasswordIncorrect: break
            default: await loadList()
            }
            throw wasLocked ? VaultError.locked : error
        }
        guard token == generation else { throw VaultError.locked }
    }

    /// Sets a new master password without the old one: with the recovery code, or with the key that the CLI has
    /// on this Mac after Touch ID or the login password. `.invalidInput` is the CLI's sentence about the new
    /// password. Any other failure can leave the CLI locked, and the list shows it.
    public func resetMasterPassword(to new: SecretValue, recoveryCode: SecretValue? = nil) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isUnlockingCLI, !isSaving, !isChangingSession, !isBusyElsewhere() else { throw VaultError.busy }
        let token = generation
        isSaving = true
        isChangingSession = true
        defer {
            isSaving = false
            isChangingSession = false
            guarded = nil
        }
        noteActivity()
        changeStarts()
        // Whether the reset itself was sent. Before that nothing has changed.
        var wasSent = false
        do {
            if let recoveryCode {
                wasSent = true
                try await client.resetPassword(to: new, recoveryCode: recoveryCode)
            } else {
                guarded = .checking
                let reviewed = try await client.reviewPasswordReset()
                guard token == generation else { throw VaultError.locked }
                guarded = .authenticating
                try await authenticator.confirm(reason: AuthenticationReason.resetPassword)
                guard token == generation else { throw VaultError.locked }
                guarded = .running
                noteActivity()
                wasSent = true
                try await client.resetPassword(to: new, reviewed: reviewed)
            }
        } catch {
            let error = Self.vaultError(from: error)
            let wasLocked = token != generation
            if error.isAboutSession, !wasLocked {
                endSession(error)
                throw error
            }
            switch error {
            case .invalidInput, .recoveryCodeInvalid, .recoveryCodeWrong, .noRecoveryCode, .unsupportedCLI: break
            default: if wasSent { await loadList() }
            }
            throw wasLocked ? VaultError.locked : error
        }
        guard token == generation else { throw VaultError.locked }
    }

    public func lock() {
        isUnlocked = false
        locks += 1
        clear(phase: makeClient() == nil ? .needsSetup(nil) : .locked(nil))
    }

    /// For an error with `isAboutSession`, from this store or from the project store: nothing can be
    /// loaded until the person did something outside of the app. Everything is dropped as on a lock,
    /// but `reload()` works without another Touch ID.
    func endSession(_ error: VaultError) {
        guard isUnlocked else { return }
        switch error {
        case .untrustedExecutable, .notConfigured: clear(phase: .needsSetup(error))
        default: clear(phase: .failed(error))
        }
    }

    private func clear(phase: Phase) {
        // A reload that still finds no session leaves a sign-in running.
        if case .failed(.signedOut) = phase {} else { cancelSignIn() }
        if !Self.needsUnlock(phase) { cancelDeviceUnlock() }
        generation += 1
        listTicket = nil
        detailTickets = [:]
        isRefreshing = false
        guarded = nil
        items = []
        omitted = 0
        details = [:]
        lastRefreshed = nil
        lockCount += 1
        self.phase = phase
        for handler in lockHandlers { handler() }
    }

    /// Runs `handler` inside every `lock()` and when the session ends, whatever caused it, so other
    /// stores can't outlive it.
    public func onLock(_ handler: @escaping @MainActor () -> Void) {
        lockHandlers.append(handler)
    }

    /// Call after the trusted executable or authentication requirement changes.
    public func configurationDidChange() {
        lock()
    }

    public func noteActivity() {
        lastActivity = now()
    }

    public func autoLockIfIdle(timeout: TimeInterval) {
        guard isUnlocked, now().timeIntervalSince(lastActivity) >= timeout else { return }
        lock()
    }

    private func takeTicket() -> Int {
        lastTicket += 1
        return lastTicket
    }

    nonisolated static func vaultError(from error: any Error) -> VaultError {
        if let error = error as? VaultError { return error }
        if let error = error as? ExecutableTrustError { return .untrustedExecutable(error) }
        return .commandFailed(status: -1, detail: nil)
    }
}

extension UserAuthenticating {
    /// Asks, and throws a `VaultError` and nothing else.
    @MainActor
    func confirm(reason: String) async throws(VaultError) {
        do {
            try await authenticate(reason: reason)
        } catch {
            throw error as? VaultError ?? .authenticationFailed
        }
    }
}
