import Foundation
import Observation

/// Puts secret values on the clipboard. Core never reads the clipboard.
@MainActor
public protocol SecretClipboard: AnyObject {
    /// Replaces the clipboard's contents and marks the value as concealed.
    func write(_ value: SecretValue)
    /// Clears the clipboard only if it still holds what the last `write` put there.
    func clearIfUnchanged()
}

/// Runs an action once after a delay. Tests replace it so that they don't wait.
public struct DelayTimer: Sendable {
    public typealias Cancel = @MainActor () -> Void

    let start: @MainActor (TimeInterval, @escaping @MainActor () -> Void) -> Cancel

    public init(start: @escaping @MainActor (TimeInterval, @escaping @MainActor () -> Void) -> Cancel) {
        self.start = start
    }

    /// The continuous clock also counts the time that the Mac sleeps.
    public static let live = DelayTimer { seconds, action in
        let task = Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds), clock: .continuous)
            guard !Task.isCancelled else { return }
            action()
        }
        return { task.cancel() }
    }
}

/// Shows and copies stored values. Every load asks for Touch ID or the login password first, whatever
/// the app's own setting says. At most one value is in memory at a time.
@MainActor
@Observable
public final class SecretRevealer {
    public enum Request: Hashable, Sendable {
        case show(SecretRef)
        case copy(SecretRef)
        case showVersion(Int, of: SecretRef)
        case copyVersion(Int, of: SecretRef)
        case showField(VaultFieldRef)
        case copyField(VaultFieldRef)

        /// Nil for a field of a vault item.
        public var ref: SecretRef? {
            switch self {
            case .show(let ref), .copy(let ref), .showVersion(_, let ref), .copyVersion(_, let ref): ref
            case .showField, .copyField: nil
            }
        }

        public var field: VaultFieldRef? {
            switch self {
            case .showField(let field), .copyField(let field): field
            case .show, .copy, .showVersion, .copyVersion: nil
            }
        }

        var isCopy: Bool {
            switch self {
            case .copy, .copyVersion, .copyField: true
            case .show, .showVersion, .showField: false
            }
        }

        /// The system puts this after "Relic is trying to". `item` is the listed name of a field's item.
        func authenticationReason(item: String = "") -> String {
            func key(_ ref: SecretRef) -> String { AuthenticationReason.shortened(ListedName(ref.secret.key).display) }
            return switch self {
            case .show(let ref): "show the value of \(key(ref))"
            case .copy(let ref): "copy the value of \(key(ref))"
            case .showVersion(let version, let ref): "show version \(version) of \(key(ref))"
            case .copyVersion(let version, let ref): "copy version \(version) of \(key(ref))"
            case .showField(let field): AuthenticationReason.show(field.field, of: item)
            case .copyField(let field): AuthenticationReason.copy(field.field, of: item)
            }
        }
    }

    public enum CopyFormat: Sendable {
        case value
        /// `KEY=value` for a .env file.
        case envLine
    }

    public enum Content: Equatable, Sendable {
        case value(SecretRef, RevealedSecret)
        case version(Int, of: SecretRef, SecretValue)
        case field(VaultFieldRef, SecretValue)

        /// Nil for a field of a vault item.
        public var ref: SecretRef? {
            switch self {
            case .value(let ref, _), .version(_, let ref, _): ref
            case .field: nil
            }
        }

        var value: SecretValue {
            switch self {
            case .value(_, let secret): secret.value
            case .version(_, _, let value), .field(_, let value): value
            }
        }
    }

    public enum State: Equatable, Sendable {
        case hidden
        case authenticating(Request)
        case loading(Request)
        case shown(Content, until: Date)
        case failed(Request, VaultError)

        var request: Request? {
            switch self {
            case .authenticating(let request), .loading(let request): request
            case .hidden, .shown, .failed: nil
            }
        }
    }

    public static let visibleDuration: TimeInterval = 30
    public static let clipboardDuration: TimeInterval = 30

    public private(set) var state: State = .hidden

    /// Set by the store that owns this object. Throws when the app is locked or the value can't be read.
    @ObservationIgnored var resolve: @MainActor (SecretRef) throws -> (client: any ProjectClient, secret: SecretAddress)
        = { _ in throw VaultError.locked }
    /// Set by the store that owns this object. Throws when the app is locked or the field isn't what its item shows.
    @ObservationIgnored var resolveField: @MainActor (VaultFieldRef) throws -> (client: any VaultClient, itemName: String)
        = { _ in throw VaultError.locked }
    /// Set by the store that owns this object. Loads the item again, because it has another revision.
    @ObservationIgnored var fieldHasChanged: @MainActor (VaultFieldRef) async -> Void = { _ in }
    /// Set by the store that owns this object. Ends the session, which locks this object too.
    @ObservationIgnored var endSession: @MainActor (VaultError) -> Void = { _ in }
    /// Set by the store that owns this object. Runs when the CLI refused a read for want of a grant.
    @ObservationIgnored var readWasRefused: @MainActor (SecretRef) -> Void = { _ in }
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var cancelHiding: DelayTimer.Cancel?
    @ObservationIgnored private var cancelClearing: DelayTimer.Cancel?
    @ObservationIgnored private let authenticator: any UserAuthenticating
    @ObservationIgnored private let clipboard: any SecretClipboard
    @ObservationIgnored private let timer: DelayTimer
    @ObservationIgnored private let now: @MainActor () -> Date

    init(authenticator: any UserAuthenticating, clipboard: any SecretClipboard, timer: DelayTimer,
         now: @escaping @MainActor () -> Date) {
        self.authenticator = authenticator
        self.clipboard = clipboard
        self.timer = timer
        self.now = now
    }

    /// Shows the current value for 30 seconds. Hides whatever was shown before.
    public func show(_ ref: SecretRef) async {
        await present(.show(ref))
    }

    /// Shows the value of one version for 30 seconds. Hides whatever was shown before.
    public func showVersion(_ version: Int, of ref: SecretRef) async {
        await present(.showVersion(version, of: ref))
    }

    /// Copies the current value. Returns true once it is on the clipboard.
    @discardableResult
    public func copy(_ ref: SecretRef, as format: CopyFormat = .value) async -> Bool {
        if case .shown(.value(ref, let secret), _) = state {
            write(secret.value, of: ref, as: format)
            return true
        }
        return await load(.copy(ref), as: format)
    }

    /// Copies the value of one version. Returns true once it is on the clipboard.
    @discardableResult
    public func copyVersion(_ version: Int, of ref: SecretRef) async -> Bool {
        if case .shown(.version(version, ref, let value), _) = state {
            write(value, of: ref, as: .value)
            return true
        }
        return await load(.copyVersion(version, of: ref), as: .value)
    }

    /// Shows a field of a vault item for 30 seconds. Hides whatever was shown before. With `.reviewChanged`
    /// the item has another revision and was loaded again.
    public func showField(_ field: VaultFieldRef) async {
        await present(.showField(field))
    }

    /// Copies a field of a vault item. Returns true once it is on the clipboard.
    @discardableResult
    public func copyField(_ field: VaultFieldRef) async -> Bool {
        if case .shown(.field(field, let value), _) = state {
            write(value)
            return true
        }
        return await load(.copyField(field), as: .value)
    }

    /// Call when the selection changes or the window closes. A copy that was already asked for goes on.
    public func hide() {
        if let request = state.request, request.isCopy { return }
        reset()
    }

    /// Drops everything, also a request that waits for Touch ID or for the CLI.
    func lock() {
        reset()
        if cancelClearing != nil { clearClipboard() }
    }

    private func reset() {
        generation += 1
        cancelHiding?()
        cancelHiding = nil
        state = .hidden
    }

    private func present(_ request: Request) async {
        guard let content = await fetch(request) else { return }
        state = .shown(content, until: now().addingTimeInterval(Self.visibleDuration))
        cancelHiding = timer.start(Self.visibleDuration) { [weak self] in self?.reset() }
    }

    private func load(_ request: Request, as format: CopyFormat) async -> Bool {
        guard let content = await fetch(request) else { return false }
        state = .hidden
        if let ref = content.ref { write(content.value, of: ref, as: format) } else { write(content.value) }
        return true
    }

    /// Authenticates, then loads. Returns nil when it failed, or when it was replaced or locked meanwhile.
    private func fetch(_ request: Request) async -> Content? {
        guard state.request != request else { return nil }
        reset()
        let token = generation
        do {
            // Before the prompt, so nobody authenticates for something that can't be loaded.
            let target = try target(of: request)
            state = .authenticating(request)
            try await authenticator.confirm(reason: target.reason)
            guard token == generation else { return nil }
            state = .loading(request)
            let content = try await target.load()
            guard token == generation else { return nil }
            // The item can have changed while the CLI read it.
            if let field = request.field { _ = try resolveField(field) }
            return content
        } catch {
            guard token == generation else { return nil }
            let vaultError = VaultStore.vaultError(from: error)
            if vaultError.isAboutSession {
                state = .hidden
                endSession(vaultError)
            } else {
                let wasSent = state == .loading(request)
                state = vaultError == .locked ? .hidden : .failed(request, vaultError)
                if wasSent, case .protectedEnvironment = vaultError, let ref = request.ref { readWasRefused(ref) }
                if vaultError == .reviewChanged, let field = request.field { await fieldHasChanged(field) }
            }
            return nil
        }
    }

    private struct Target {
        let reason: String
        let load: @MainActor () async throws -> Content
    }

    private func target(of request: Request) throws -> Target {
        switch request {
        case .show(let ref), .copy(let ref):
            let (client, secret) = try resolve(ref)
            return Target(reason: request.authenticationReason()) { .value(ref, try await client.secretValue(secret)) }
        case .showVersion(let version, let ref), .copyVersion(let version, let ref):
            let (client, secret) = try resolve(ref)
            return Target(reason: request.authenticationReason()) {
                .version(version, of: ref, try await client.value(ofVersion: version, of: secret))
            }
        case .showField(let field), .copyField(let field):
            let (client, item) = try resolveField(field)
            return Target(reason: request.authenticationReason(item: item)) {
                .field(field, try await client.value(ofField: field.field, item: field.itemID, revision: field.revision))
            }
        }
    }

    private func write(_ value: SecretValue, of ref: SecretRef, as format: CopyFormat) {
        switch format {
        case .value: write(value)
        case .envLine: write(SecretValue(EnvLine.format(key: ref.secret.key, value: value.reveal())))
        }
    }

    /// Puts a value on the clipboard that isn't a stored one. The clipboard is cleared as for any other.
    func write(_ value: SecretValue) {
        cancelClearing?()
        clipboard.write(value)
        cancelClearing = timer.start(Self.clipboardDuration) { [weak self] in self?.clearClipboard() }
    }

    private func clearClipboard() {
        cancelClearing?()
        cancelClearing = nil
        clipboard.clearIfUnchanged()
    }
}
