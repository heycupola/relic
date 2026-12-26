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

    static func expiring(_ id: String, _ name: String, kind: String = "api", at date: Date?,
                         certificateUnreadable: Bool = false) -> VaultItem {
        VaultItem(id: id, name: name, kind: kind, revision: 1, updatedAt: Date(timeIntervalSince1970: 0),
                  linkCount: 0, expiry: VaultExpiry(date: date, certificateUnreadable: certificateUnreadable))
    }

    static func detail(_ id: String, revision: Int = 1) -> VaultItemDetail {
        VaultItemDetail(id: id, revision: revision, fields: ["value"], links: [])
    }

    /// The shape `vaultShow` prints in apps/cli/commands/vault.ts.
    static let showJSON = Data("""
    {
      "id": "itm_a1",
      "name": "Stripe test key",
      "kind": "api",
      "revision": 3,
      "updatedAt": 1700000000000,
      "linkCount": 2,
      "fields": [
        "value",
        "key_id",
        "expires_at"
      ],
      "links": [
        {
          "projectId": "prj_1",
          "environmentId": "env_1",
          "environment": "development",
          "folder": "Web app",
          "as": "STRIPE_KEY",
          "field": "value",
          "override": false
        },
        {
          "projectId": "prj_2",
          "environmentId": "env_2",
          "environment": "dev",
          "profile": "server",
          "as": "STRIPE_KEY_ID",
          "field": "key_id",
          "override": true
        }
      ]
    }
    """.utf8)

    static let addedJSON = Data("""
    {"id":"itm_new","name":"Stripe","kind":"api","revision":1,"updatedAt":1700000000000,"linkCount":0}
    """.utf8)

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

    /// Notes the late input as the request's stdin. The process is this one.
    func run(_ request: CommandRequest, lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
        var request = request
        request.standardInput = lateInput(getpid())
        return try await run(request)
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

actor MockVaultClient: VaultClient, SessionClient {
    nonisolated let steps = StepSwitch()
    var changeError: VaultError?
    private(set) var changes: [String] = []
    private var holdNextChange = false
    var listResult: Result<VaultList, VaultError>
    var addError: VaultError?
    private var detailResults: [String: Result<VaultItemDetail, VaultError>] = [:]
    private(set) var listCalls = 0
    private(set) var showCalls: [String] = []
    private(set) var added: [NewCredential] = []
    private var gate: CheckedContinuation<Void, Never>?
    private var holdNextList = false
    private var holdNextShow = false

    init(items: [VaultItem] = [], listError: VaultError? = nil) {
        listResult = listError.map { .failure($0) } ?? .success(VaultList(items: items))
    }

    func setItems(_ items: [VaultItem], omitted: Int = 0) { listResult = .success(VaultList(items: items, omitted: omitted)) }
    func setListError(_ error: VaultError) { listResult = .failure(error) }
    func setAddError(_ error: VaultError?) { addError = error }
    func setDetail(_ detail: VaultItemDetail) { detailResults[detail.id] = .success(detail) }
    func setDetailError(_ error: VaultError, for id: String) { detailResults[id] = .failure(error) }
    func holdNext() { holdNextList = true }
    func holdNextDetail() { holdNextShow = true }

    func release() {
        gate?.resume()
        gate = nil
    }

    var isHolding: Bool { gate != nil }

    func listItems() async throws -> VaultList {
        listCalls += 1
        if holdNextList {
            holdNextList = false
            await withCheckedContinuation { gate = $0 }
        }
        return try listResult.get()
    }

    func showItem(_ id: String) async throws -> VaultItemDetail {
        showCalls.append(id)
        // Read first, so a held call answers with what was current when it started.
        let result = detailResults[id] ?? .failure(.commandFailed(status: 1, detail: nil))
        if holdNextShow {
            holdNextShow = false
            await withCheckedContinuation { gate = $0 }
        }
        return try result.get()
    }

    func add(_ credential: NewCredential) async throws -> String {
        if let addError { throw addError }
        added.append(credential)
        return "new"
    }

    func setChangeError(_ error: VaultError?) { changeError = error }
    func holdNextOne() { holdNextChange = true }

    private func change(_ call: String) async throws {
        changes.append(call)
        let error = changeError
        if holdNextChange {
            holdNextChange = false
            await withCheckedContinuation { gate = $0 }
        }
        if let error { throw error }
    }

    func update(_ change: VaultItemChange, of id: String, ifRevision revision: Int) async throws {
        try await self.change("update \(id) \(revision) \(change.name ?? "-") \(change.fields.keys.sorted())")
    }

    func delete(_ id: String) async throws { try await change("delete \(id)") }

    func setExpiry(_ date: Date?, of id: String) async throws {
        try await change("expiry \(id) \(date.map { String(Int($0.timeIntervalSince1970)) } ?? "none")")
    }

    func link(_ link: NewVaultLink, of id: String) async throws {
        try await change("link \(id) \(link.variable)\(link.replacesExisting ? " replacing" : "")")
    }

    func value(ofField field: String, item id: String, revision: Int) async throws -> SecretValue {
        try await change("reveal \(id) \(field) \(revision)")
        return SecretValue("synthetic-field")
    }

    func unlink(_ link: VaultLink, of id: String) async throws { try await change("unlink \(id) \(link.variable)") }

    nonisolated func canOffer(_ step: SessionStep) -> Bool { steps.isOn }
    func unlock(with password: SecretValue) async throws { try await change("unlock") }
    func signOut() async throws { try await change("sign out") }
    func changePassword(from current: SecretValue, to new: SecretValue) async throws { try await change("change password") }
}

/// What a mock says about the session's steps.
final class StepSwitch: @unchecked Sendable {
    private let lock = NSLock()
    private var value = true

    var isOn: Bool {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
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
