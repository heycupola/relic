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

    public private(set) var phase: Phase
    public private(set) var items: [VaultItem] = []
    /// Items of the vault list that the app couldn't read.
    public private(set) var omitted = 0
    /// Field names and links of the items that were opened, only while unlocked.
    public private(set) var details: [VaultItem.ID: DetailState] = [:]
    public private(set) var isUnlocked = false
    public private(set) var isRefreshing = false
    public private(set) var isSaving = false
    public private(set) var lastRefreshed: Date?
    /// Increments on every lock, and when the session ends, so views can discard drafts and transient state.
    public private(set) var lockCount = 0

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var lastActivity: Date
    @ObservationIgnored private let makeClient: @MainActor () -> (any VaultClient)?
    @ObservationIgnored private let authenticator: any UserAuthenticating
    @ObservationIgnored private let requiresAuthentication: @MainActor () -> Bool
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private var lockHandlers: [@MainActor () -> Void] = []

    public static let authenticationReason = "unlock your Relic credential list"

    public init(
        makeClient: @escaping @MainActor () -> (any VaultClient)?,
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
        guard isUnlocked, !isRefreshing else { return }
        guard let client = makeClient() else {
            endSession(.notConfigured)
            return
        }
        let token = generation
        if phase != .ready { phase = .loading }
        isRefreshing = true
        do {
            let list = try await client.listItems()
            guard token == generation else { return }
            items = list.items
            omitted = list.omitted
            dropStaleDetails()
            lastRefreshed = now()
            phase = .ready
        } catch {
            guard token == generation else { return }
            let error = Self.vaultError(from: error)
            guard !error.isAboutSession else {
                endSession(error)
                return
            }
            items = []
            omitted = 0
            details = [:]
            phase = .failed(error)
        }
        isRefreshing = false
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
        let token = generation
        details[id] = .loading
        do {
            var detail = try await client.showItem(id)
            guard token == generation else { return }
            // A reload can bring a newer revision while the older one is on its way. Ask once more.
            if let latest = currentRevision(of: id), latest > detail.revision {
                detail = try await client.showItem(id)
                guard token == generation else { return }
            }
            finishDetail(id, .loaded(detail))
        } catch {
            guard token == generation else { return }
            finishDetail(id, .failed(Self.vaultError(from: error)))
        }
    }

    private func finishDetail(_ id: VaultItem.ID, _ state: DetailState) {
        if currentRevision(of: id) == nil {
            details.removeValue(forKey: id)
        } else {
            details[id] = state
        }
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
    }

    /// Saves through the CLI, then refreshes the list. Returns the new item's ID. Throws `VaultError`
    /// for the form to show.
    @discardableResult
    public func add(_ credential: NewCredential) async throws -> VaultItem.ID {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isSaving else { throw VaultError.busy }
        let validated = try credential.validated()
        let token = generation
        isSaving = true
        defer { if token == generation { isSaving = false } }
        let id: VaultItem.ID
        do {
            id = try await client.add(validated)
        } catch {
            let error = Self.vaultError(from: error)
            // The item may be there. The form says to look at the list, so the list has to be new.
            if error == .outcomeUnknown, token == generation { await reload() }
            throw error
        }
        guard token == generation else { return id }
        noteActivity()
        await reload()
        return id
    }

    public func lock() {
        isUnlocked = false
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
        generation += 1
        isRefreshing = false
        isSaving = false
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
    func onLock(_ handler: @escaping @MainActor () -> Void) {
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

    static func vaultError(from error: any Error) -> VaultError {
        if let error = error as? VaultError { return error }
        if let error = error as? ExecutableTrustError { return .untrustedExecutable(error) }
        return .commandFailed(status: -1, detail: nil)
    }
}
