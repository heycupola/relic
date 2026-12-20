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

    public private(set) var phase: Phase
    public private(set) var items: [VaultItem] = []
    public private(set) var isUnlocked = false
    public private(set) var isRefreshing = false
    public private(set) var isSaving = false
    public private(set) var lastRefreshed: Date?
    /// Increments on every lock so views can discard drafts and transient state.
    public private(set) var lockCount = 0

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var lastActivity: Date
    @ObservationIgnored private let makeClient: @MainActor () -> (any VaultClient)?
    @ObservationIgnored private let authenticator: any UserAuthenticating
    @ObservationIgnored private let requiresAuthentication: @MainActor () -> Bool
    @ObservationIgnored private let now: @MainActor () -> Date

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
            phase = .needsSetup(nil)
            return
        }
        let token = generation
        if phase != .ready { phase = .loading }
        isRefreshing = true
        do {
            let list = try await client.listItems()
            guard token == generation else { return }
            items = list
            lastRefreshed = now()
            phase = .ready
        } catch {
            guard token == generation else { return }
            items = []
            let vaultError = Self.vaultError(from: error)
            if case .untrustedExecutable = vaultError {
                phase = .needsSetup(vaultError)
            } else {
                phase = .failed(vaultError)
            }
        }
        isRefreshing = false
    }

    /// Saves through the CLI, then refreshes the list. Throws `VaultError` for the form to show.
    public func add(_ credential: NewCredential) async throws {
        guard isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isSaving else { return }
        let validated = try credential.validated()
        let token = generation
        isSaving = true
        defer { if token == generation { isSaving = false } }
        do {
            try await client.add(validated)
        } catch {
            throw Self.vaultError(from: error)
        }
        guard token == generation else { return }
        noteActivity()
        await reload()
    }

    public func lock() {
        generation += 1
        isUnlocked = false
        isRefreshing = false
        isSaving = false
        items = []
        lastRefreshed = nil
        lockCount += 1
        phase = makeClient() == nil ? .needsSetup(nil) : .locked(nil)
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
