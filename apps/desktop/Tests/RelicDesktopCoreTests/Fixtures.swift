import Foundation
@testable import RelicDesktopCore

enum Fixtures {
    static let executable = ValidatedExecutable(
        configuredPath: "/opt/example/bin/relic",
        resolvedPath: "/opt/example/libexec/relic",
        sha256: String(repeating: "ab", count: 32),
        size: 1234
    )

    static func item(_ id: String, _ name: String, kind: String = "api", updated: Double = 1_700_000_000_000,
                     revision: Int = 1, links: Int = 0) -> VaultItem {
        VaultItem(id: id, name: name, kind: kind, revision: revision,
                  updatedAt: Date(timeIntervalSince1970: updated / 1000), linkCount: links)
    }

    static let listJSON = Data("""
    [
      {"id":"itm_a1","name":"Stripe test key","kind":"api","revision":3,"updatedAt":1700000000000,"linkCount":2},
      {"id":"itm_b2","name":"GitHub","kind":"login","revision":1,"updatedAt":1700000500000,"linkCount":0}
    ]
    """.utf8)
}

/// Records requests and replays canned results. Never launches anything.
final class MockRunner: CommandRunning, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [CommandRequest] = []
    private let respond: @Sendable (CommandRequest) throws -> CommandResult

    init(_ respond: @escaping @Sendable (CommandRequest) throws -> CommandResult) {
        self.respond = respond
    }

    var requests: [CommandRequest] {
        lock.lock(); defer { lock.unlock() }
        return _requests
    }

    func run(_ request: CommandRequest) async throws -> CommandResult {
        lock.withLock { _requests.append(request) }
        return try respond(request)
    }
}

/// Deterministic byte source cycling through a fixed sequence.
struct SequenceRandom: RandomByteSource {
    let bytes: [UInt8]

    func fill(_ buffer: UnsafeMutableRawBufferPointer) throws {
        for index in 0..<buffer.count {
            buffer[index] = bytes[index % bytes.count]
        }
    }
}

struct FailingRandom: RandomByteSource {
    func fill(_ buffer: UnsafeMutableRawBufferPointer) throws {
        throw RandomSourceError(status: -1)
    }
}

actor MockVaultClient: VaultClient {
    var listResult: Result<[VaultItem], VaultError>
    var addError: VaultError?
    private(set) var listCalls = 0
    private(set) var added: [NewCredential] = []
    private var gate: CheckedContinuation<Void, Never>?
    private var holdNextList = false

    init(items: [VaultItem] = [], listError: VaultError? = nil) {
        listResult = listError.map { .failure($0) } ?? .success(items)
    }

    func setItems(_ items: [VaultItem]) { listResult = .success(items) }
    func setAddError(_ error: VaultError?) { addError = error }
    func holdNext() { holdNextList = true }

    func release() {
        gate?.resume()
        gate = nil
    }

    var isHolding: Bool { gate != nil }

    func listItems() async throws -> [VaultItem] {
        listCalls += 1
        if holdNextList {
            holdNextList = false
            await withCheckedContinuation { gate = $0 }
        }
        return try listResult.get()
    }

    func add(_ credential: NewCredential) async throws {
        if let addError { throw addError }
        added.append(credential)
    }
}

final class MockAuthenticator: UserAuthenticating, @unchecked Sendable {
    private let lock = NSLock()
    private var _calls = 0
    var error: VaultError?

    init(error: VaultError? = nil) { self.error = error }

    var calls: Int { lock.lock(); defer { lock.unlock() }; return _calls }

    func authenticate(reason: String) async throws {
        lock.withLock { _calls += 1 }
        if let error { throw error }
    }
}

@MainActor
final class TestClock {
    var now = Date(timeIntervalSince1970: 1_700_000_000)
    func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
}
