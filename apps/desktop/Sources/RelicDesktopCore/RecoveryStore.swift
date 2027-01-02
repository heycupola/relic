import Foundation
import Observation

/// The recovery code of the account, and the devices that ask this Mac for the account's key. Holds dates and
/// counts only, while the app is unlocked. A new code is returned to the caller and never kept here.
@MainActor
@Observable
public final class RecoveryStore {
    public enum State: Equatable, Sendable {
        case idle
        case loading
        case ready(RecoveryStatus)
        case failed(VaultError)
    }

    public private(set) var state = State.idle
    /// One change runs at a time. Stays set across a lock, so that an unfinished one isn't sent twice.
    public private(set) var isChanging = false
    /// Where a change is that asks for Touch ID or the login password. Nil when none runs.
    public private(set) var guarded: GuardedStep?
    /// True from the moment that a new code can work until the person said that they saved it. It outlasts a
    /// lock, which takes a code off the screen: the code before it doesn't work any more by then.
    public private(set) var hasUnsavedCode = false

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let vault: VaultStore
    @ObservationIgnored private let makeClient: @MainActor () -> (any RecoveryClient)?
    @ObservationIgnored private let authenticator: any UserAuthenticating

    public init(vault: VaultStore, makeClient: @escaping @MainActor () -> (any RecoveryClient)?,
                authenticator: any UserAuthenticating) {
        self.vault = vault
        self.makeClient = makeClient
        self.authenticator = authenticator
        vault.onLock { [weak self] in self?.clear() }
    }

    public var status: RecoveryStatus? {
        if case .ready(let status) = state { status } else { nil }
    }

    // MARK: Status

    /// Does nothing while the status loads or is loaded.
    public func load() async {
        switch state {
        case .loading, .ready: return
        case .idle, .failed: await reload()
        }
    }

    /// Keeps the status on screen until the new one is here.
    public func reload() async {
        guard vault.isUnlocked, let client = makeClient() else { return }
        generation += 1
        let token = generation
        if status == nil { state = .loading }
        do {
            let status = try await client.recoveryStatus()
            guard token == generation else { return }
            state = .ready(status)
            // Removed in a terminal or on the website: there is nothing left to replace.
            if status.codeCreatedAt == nil, !isChanging { hasUnsavedCode = false }
        } catch {
            guard token == generation else { return }
            let error = VaultStore.vaultError(from: error)
            state = .failed(error)
            if error.isAboutSession { vault.endSession(error) }
        }
    }

    // MARK: The recovery code

    /// Asks for Touch ID or the login password. Throws `.reviewChanged` when the account has another code, or
    /// one more or less, than the status on screen says. Call `codeWasSaved()` when the person has it.
    public func createCode() async throws -> SecretValue {
        guard let shown = status else { throw VaultError.invalidInput("Load the recovery code first.") }
        let created = shown.codeCreatedAt
        let hadUnsavedCode = hasUnsavedCode
        let code = try await change(reason: AuthenticationReason.createRecoveryCode(replacing: created != nil)) { client -> ConsentAction.RecoveryCreate in
            let review = try await client.reviewNewRecoveryCode()
            guard review.replacesCreatedAt.map({ RecoveryDecoder.date(milliseconds: Double($0)) }) == created
            else { throw VaultError.reviewChanged }
            return review
        } run: { client, review -> SecretValue in
            // The answer can get lost from here on, and a lock can come before it.
            self.hasUnsavedCode = true
            do {
                return try await client.createRecoveryCode(review)
            } catch {
                switch VaultStore.vaultError(from: error) {
                // The code may exist. The CLI's own sentence says so for some of the failures.
                case .outcomeUnknown, .commandFailed: break
                default: self.hasUnsavedCode = hadUnsavedCode
                }
                throw error
            }
        }
        // Not before the code is on screen.
        Task { [weak self] in await self?.reload() }
        return code
    }

    /// The person said that they saved the code that `createCode` returned.
    public func codeWasSaved() {
        hasUnsavedCode = false
    }

    /// Throws `.recoveryCodeInvalid` or `.recoveryCodeWrong` for a code that doesn't open the account.
    public func check(_ code: SecretValue) async throws {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        let locks = vault.lockCount
        vault.noteActivity()
        do {
            try await client.checkRecoveryCode(code)
        } catch {
            guard locks == vault.lockCount else { throw VaultError.locked }
            let error = VaultStore.vaultError(from: error)
            if error.isAboutSession { vault.endSession(error) }
            // Removed elsewhere meanwhile.
            if error == .noRecoveryCode { await reload() }
            throw error
        }
        guard locks == vault.lockCount else { throw VaultError.locked }
    }

    /// Asks for Touch ID or the login password.
    public func removeCode() async throws {
        guard let created = status?.codeCreatedAt else { throw VaultError.noRecoveryCode }
        try await change(reason: AuthenticationReason.removeRecoveryCode) { client -> ConsentAction.RecoveryRemove in
            let review = try await client.reviewRecoveryCodeRemoval()
            guard RecoveryDecoder.date(milliseconds: Double(review.createdAt)) == created
            else { throw VaultError.reviewChanged }
            return review
        } run: { client, review in
            try await client.removeRecoveryCode(review)
        }
        hasUnsavedCode = false
        await reload()
    }

    // MARK: Other devices

    /// What the approval of a device is for. The text is safe to show.
    public struct DeviceApproval: Equatable, Sendable {
        /// What the other device calls itself.
        public let name: String
        /// The account whose secrets it gets. Nil when the CLI has no email for it.
        public let email: String?
        public let code: String
        let action: ConsentAction

        init(_ device: ConsentAction.DeviceApprove) {
            name = CLIDocument.label(device.deviceName)
            email = CLIDocument.visibleLabel(device.email)
            code = device.code
            action = .deviceApprove(device)
        }
    }

    public func waitingDevices() async throws -> [WaitingDevice] {
        try await look { try await $0.waitingDevices() }
    }

    /// Finds the device that shows this code. Changes nothing.
    public func reviewDevice(withCode code: String) async throws -> DeviceApproval {
        DeviceApproval(try await look { try await $0.reviewDevice(withCode: code) })
    }

    /// Asks for Touch ID or the login password, and gives the device the account's key.
    public func approve(_ approval: DeviceApproval) async throws {
        guard case .deviceApprove(let device) = approval.action else { throw VaultError.reviewChanged }
        try await change(reason: AuthenticationReason.approveDevice(device.deviceName)) { _ -> ConsentAction.DeviceApprove in
            device
        } run: { client, device in
            try await client.approveDevice(device)
        }
    }

    /// Asks nothing: a denied device gets nothing, and can ask again.
    public func deny(_ device: WaitingDevice) async throws {
        try await look { try await $0.denyDevice(id: device.id) }
    }

    // MARK: Running

    private func look<Output: Sendable>(
        _ load: @MainActor (any RecoveryClient) async throws -> Output
    ) async throws -> Output {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        let locks = vault.lockCount
        vault.noteActivity()
        do {
            let output = try await load(client)
            guard locks == vault.lockCount else { throw VaultError.locked }
            return output
        } catch {
            guard locks == vault.lockCount else { throw VaultError.locked }
            let error = VaultStore.vaultError(from: error)
            if error.isAboutSession { vault.endSession(error) }
            throw error
        }
    }

    /// Reviews, asks, then runs. Loads the status again after a failure that says it is old.
    private func change<Review: Sendable, Output: Sendable>(
        reason: String,
        review: @MainActor (any RecoveryClient) async throws -> Review,
        run: @MainActor (any RecoveryClient, Review) async throws -> Output
    ) async throws -> Output {
        guard vault.isUnlocked else { throw VaultError.locked }
        guard let client = makeClient() else { throw VaultError.notConfigured }
        guard !isChanging, !vault.isSaving, !vault.isChangingSession, !vault.isBusyElsewhere() else { throw VaultError.busy }
        let locks = vault.lockCount
        isChanging = true
        defer {
            isChanging = false
            guarded = nil
        }
        vault.noteActivity()
        vault.changeStarts()
        do {
            guarded = .checking
            let reviewed = try await review(client)
            guard locks == vault.lockCount else { throw VaultError.locked }
            guarded = .authenticating
            try await authenticator.confirm(reason: reason)
            guard locks == vault.lockCount else { throw VaultError.locked }
            guarded = .running
            vault.noteActivity()
            let output = try await run(client, reviewed)
            guard locks == vault.lockCount else { throw VaultError.locked }
            return output
        } catch {
            guard locks == vault.lockCount else { throw VaultError.locked }
            let error = VaultStore.vaultError(from: error)
            if error.isAboutSession {
                vault.endSession(error)
            } else if error.leavesListsInDoubt || error.saysListsAreOld || error == .noRecoveryCode {
                await reload()
                guard locks == vault.lockCount else { throw VaultError.locked }
            }
            throw error
        }
    }

    private func clear() {
        generation += 1
        state = .idle
        guarded = nil
    }
}
