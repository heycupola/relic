import Darwin
import Foundation
import Testing
@testable import RelicDesktopCore

func sampleRequest(
    command: [String] = ["npm", "run", "test"],
    cwd: String = "/work/app",
    keyNames: [String]? = ["API_KEY", "DATABASE_URL"],
    keys: [String]? = nil,
    lease: String? = nil,
    output: String? = nil,
    folder: String? = "db",
    allowSession: Bool = true,
    timeoutMs: Double = 5_000
) -> ApprovalPromptRequest {
    ApprovalPromptRequest(
        command: command,
        cwd: cwd,
        projectId: "proj_123",
        environment: "development",
        folder: folder,
        scope: "server",
        credentialSource: "session",
        allowDangerousEnvDump: false,
        timeoutSeconds: 120,
        keyNames: keyNames,
        keys: keys,
        lease: lease,
        output: output,
        allowSession: allowSession,
        sessionTtlMs: 900_000,
        timeoutMs: timeoutMs
    )
}

func samplePass(
    commands: [PassCommand] = [
        PassCommand(
            command: ["bun", "test"], environment: "development",
            keys: ["DATABASE_URL", "stripe/SECRET_KEY"], lease: "15m"
        ),
    ],
    minutes: Int = 30,
    runs: Int = 10
) -> PassPromptRequest {
    PassPromptRequest(
        cwd: "/work/app", projectId: "proj_123", commands: commands, minutes: minutes, runs: runs,
        endsOnSleep: true, reviewed: false, timeoutMs: 5_000
    )
}

func connectUnix(_ path: String) throws -> Int32 {
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    #if os(macOS)
    address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    #endif
    let bytes = Array(path.utf8)
    guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else {
        close(fd)
        throw CocoaError(.fileWriteUnknown)
    }
    withUnsafeMutableBytes(of: &address.sun_path) { raw in
        raw.copyBytes(from: bytes)
        raw[bytes.count] = 0
    }
    let length = socklen_t(MemoryLayout<sockaddr_un>.size)
    let result = withUnsafePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
            connect(fd, sockaddrPointer, length)
        }
    }
    guard result == 0 else {
        close(fd)
        throw CocoaError(.fileWriteUnknown)
    }
    return fd
}

func writeAll(_ fd: Int32, _ data: Data) {
    data.withUnsafeBytes { raw in
        guard let base = raw.baseAddress else { return }
        var written = 0
        while written < raw.count {
            let count = send(fd, base.advanced(by: written), raw.count - written, 0)
            if count <= 0 {
                if count < 0 && errno == EINTR { continue }
                break
            }
            written += count
        }
    }
}

func readLine(_ fd: Int32, timeout: TimeInterval = 30) -> String? {
    var data = Data()
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
        let ready = poll(&descriptor, 1, 100)
        if ready < 0 {
            if errno == EINTR { continue }
            return nil
        }
        if ready == 0 { continue }
        if (descriptor.revents & Int16(POLLIN)) == 0 { return nil }
        var chunk = [UInt8](repeating: 0, count: 1_024)
        let count = recv(fd, &chunk, chunk.count, 0)
        if count <= 0 { return nil }
        data.append(contentsOf: chunk[0..<count])
        if let newline = data.firstIndex(of: 0x0a) {
            return String(data: data[data.startIndex..<newline], encoding: .utf8)
        }
    }
    return nil
}

@Suite("Approval protocol")
struct ApprovalProtocolTests {
    @Test func validatesRequestBounds() throws {
        #expect(try sampleRequest().validated().command == ["npm", "run", "test"])
        #expect(throws: ApprovalProtocolError.self) {
            try sampleRequest(command: []).validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try sampleRequest(cwd: "relative/dir").validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try sampleRequest(keyNames: ["", "OK"]).validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try sampleRequest(keyNames: Array(repeating: "KEY", count: 600)).validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try sampleRequest(command: [String(repeating: "x", count: 5_000)]).validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try ApprovalPromptRequest(
                command: ["ls"], cwd: "/tmp", projectId: "p", environment: "dev", folder: nil,
                scope: nil, credentialSource: "other", allowDangerousEnvDump: false,
                timeoutSeconds: 10, keyNames: nil, allowSession: false, sessionTtlMs: nil,
                timeoutMs: nil
            ).validated()
        }
        #expect(throws: ApprovalProtocolError.self) {
            try ApprovalPromptRequest(
                command: ["ls"], cwd: "/tmp", projectId: "p", environment: "dev", folder: nil,
                scope: nil, credentialSource: "session", allowDangerousEnvDump: false,
                timeoutSeconds: .nan, keyNames: nil, allowSession: false, sessionTtlMs: nil,
                timeoutMs: nil
            ).validated()
        }
    }

    @Test func aReviewedRunSaysWhatTheTerminalSays() throws {
        let reviewed = sampleRequest(keys: ["API_KEY", "np\u{200B}m"], folder: nil)
        #expect(try reviewed.validated() == reviewed)
        #expect(ApprovalDisplay.folderText(reviewed) == "(root)")
        #expect(ApprovalDisplay.runRows(reviewed) == [
            .init(label: "Only these keys", text: #""API_KEY", "np\u{200B}m""#),
            .init(label: "MCP result", text: "Exit status only. Command output is discarded."),
        ])
        #expect(ApprovalDisplay.hasEscapedCharacters(in: reviewed))

        let other = sampleRequest(folder: nil)
        #expect(ApprovalDisplay.folderText(other) == "(all)")
        #expect(ApprovalDisplay.runRows(other).isEmpty)
        #expect(!ApprovalDisplay.hasEscapedCharacters(in: other))
        #expect(ApprovalDisplay.folderText(sampleRequest(keys: ["A"])) == "\"db\"")
    }

    @Test func theLeaseAndTheOutputShowAndNeedVersion3() throws {
        let leased = sampleRequest(keys: ["DATABASE_URL"], lease: "15m", output: "redacted-tail")
        let rows = ApprovalDisplay.runRows(leased)
        #expect(rows.map(\.label) == ["Only these keys", "Database lease", "MCP result"])
        #expect(rows[1].text.hasPrefix("15m. "))
        #expect(rows[2].text.hasPrefix("If the command fails, the agent gets the last 40 lines"))
        #expect(ApprovalDisplay.runRows(sampleRequest(lease: "1h")).count == 1)

        func wire(_ version: Int, _ request: ApprovalPromptRequest) -> ApprovalWireRequest {
            ApprovalWireRequest(v: version, type: "approval", id: "abc", token: "t", request: request)
        }
        #expect(try wire(3, leased).validated(token: "t") == leased)
        for wrong in [wire(1, leased), wire(2, leased), wire(3, sampleRequest())] {
            #expect(throws: ApprovalProtocolError.invalidMessage) { try wrong.validated(token: "t") }
        }
        for lease in ["", "m", "15", "0m", "2d", "25h", "1.5h", "15M", "1000000s"] {
            #expect(throws: ApprovalProtocolError.invalidRequest("lease")) { try sampleRequest(lease: lease).validated() }
        }
        #expect(throws: ApprovalProtocolError.invalidRequest("output")) { try sampleRequest(output: "all").validated() }

        let response = ApprovalWireResponse(id: "abc", decision: .allowOnce, token: "t", version: 3)
        #expect(response.v == 3)
        #expect(response.mac == ApprovalCrypto.mac(token: "t", id: "abc", decision: "allow-once", version: 3))
        // The same value as in apps/cli/mcp/desktop-approval.test.ts.
        let token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        #expect(ApprovalCrypto.mac(token: token, id: "abc", decision: "allow-once", version: 3)
            == "9978dbb5323489849f203d02e1eece0c730406af0cefad985c6c0626b955a2a8")
        #expect(response.mac != ApprovalCrypto.mac(token: "t", id: "abc", decision: "allow-once"))
    }

    @Test func aJobPassShowsEveryLimitAndNeedsVersion4() throws {
        let pass = samplePass()
        func wire(_ version: Int, _ type: String = "pass", token: String = "t") -> PassWireRequest {
            PassWireRequest(v: version, type: type, id: "abc", token: token, pass: pass)
        }
        #expect(try wire(4).validated(token: "t") == pass)
        for wrong in [wire(1), wire(3), wire(4, "approval")] {
            #expect(throws: ApprovalProtocolError.invalidMessage) { try wrong.validated(token: "t") }
        }
        #expect(throws: ApprovalProtocolError.wrongToken) { try wire(4, token: "x").validated(token: "t") }

        let rows = ApprovalDisplay.passRows(pass.commands[0], reviewed: false)
        #expect(rows.map(\.label) == ["Environment", "Key names", "Database lease", "MCP result"])
        #expect(rows[1].text == #""DATABASE_URL", "stripe/SECRET_KEY""#)
        #expect(rows[3].text.hasPrefix("All output."))
        #expect(ApprovalDisplay.passRows(pass.commands[0], reviewed: true)[3].text.hasPrefix("Exit status only."))
        #expect([1, 60, 90, 480].map(ApprovalDisplay.minutesText) == ["1 min", "1 h", "1 h 30 min", "8 h"])
        #expect(!ApprovalDisplay.hasEscapedCharacters(in: pass))

        // The same value as in apps/cli/mcp/desktop-approval.test.ts.
        let token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        #expect(ApprovalCrypto.mac(token: token, id: "abc", decision: "allow-once", version: 4)
            == "ac434af5c7834c2aa7bc7d01a9070d6bbd65bcbfdd0e2db4712d9e14a0918f80")
    }

    @Test func aJobPassOutOfBoundsIsRefused() {
        let bad = [
            samplePass(commands: []),
            samplePass(commands: Array(repeating: samplePass().commands[0], count: 11)),
            samplePass(commands: [PassCommand(command: [], environment: "development", keys: ["A"])]),
            samplePass(commands: [PassCommand(command: ["ls"], environment: "", keys: ["A"])]),
            samplePass(commands: [PassCommand(command: ["ls"], environment: "development", keys: [])]),
            samplePass(commands: [PassCommand(command: ["ls"], environment: "development", keys: ["A"], lease: "2d")]),
            samplePass(commands: [PassCommand(command: ["ls"], environment: "development", keys: ["A"], output: "all")]),
            samplePass(minutes: 0), samplePass(minutes: 481), samplePass(runs: 0), samplePass(runs: 201),
        ]
        for pass in bad {
            #expect(throws: ApprovalProtocolError.self) { try pass.validated() }
        }
    }

    @Test func theReviewedKeysAreOptionalAndBounded() throws {
        let json = try JSONEncoder().encode(sampleRequest())
        #expect(!String(decoding: json, as: UTF8.self).contains("\"keys\""))
        #expect(try JSONDecoder().decode(ApprovalPromptRequest.self, from: json).keys == nil)
        let reviewed = try JSONEncoder().encode(sampleRequest(keys: ["A", "B"]))
        #expect(try JSONDecoder().decode(ApprovalPromptRequest.self, from: reviewed).keys == ["A", "B"])
        for keys in [["", "OK"], Array(repeating: "KEY", count: 513), [String(repeating: "x", count: 257)],
                     Array(repeating: String(repeating: "x", count: 256), count: 65)] {
            #expect(throws: ApprovalProtocolError.invalidRequest("keys")) { try sampleRequest(keys: keys).validated() }
        }
    }

    @Test func theDirectoryCantBeMovedByAVariable() {
        let home = URL(fileURLWithPath: "/Users/tester")
        func path(_ environment: [String: String]) -> String {
            ApprovalPaths.defaultDirectory(environment: environment, home: home).path
        }
        #expect(path(["RELIC_DESKTOP_APPROVAL_DIR": "/tmp/other"]) == "/Users/tester/.config/relic/desktop")
        #expect(path(["DEV": "true"]) == "/Users/tester/.config/relic-dev/desktop")
    }

    @Test func quotesControlBidiAndNonASCIICharacters() {
        #expect(ApprovalDisplay.quote("say \"hi\" \\ ok") == "\"say \\\"hi\\\" \\\\ ok\"")
        #expect(ApprovalDisplay.quote("a\nb\tc\rd") == "\"a\\nb\\tc\\rd\"")
        #expect(ApprovalDisplay.quote("rm\u{202E}fdp.exe") == "\"rm\\u{202E}fdp.exe\"")
        #expect(ApprovalDisplay.quote("np\u{200B}m") == "\"np\\u{200B}m\"")
        #expect(ApprovalDisplay.quote("a\u{1F600}") == "\"a\\u{1F600}\"")
        #expect(!ApprovalDisplay.hasEscapedCharacters("plain text"))
        #expect(ApprovalDisplay.hasEscapedCharacters("a\nb"))
        #expect(ApprovalDisplay.keyNamesText(["API_KEY", "DB"]) == "\"API_KEY\", \"DB\"")
        #expect(ApprovalDisplay.keyNamesText([]) == "(none)")
        #expect(ApprovalDisplay.keyNamesText(nil) == "(not listed)")
    }

    @Test func wireRequestChecksVersionIdentifierAndToken() throws {
        let token = ApprovalCrypto.randomToken()
        #expect(token.count == 64)
        let wire = ApprovalWireRequest(
            v: 1, type: "approval", id: "abc123", token: token, request: sampleRequest()
        )
        #expect(try wire.validated(token: token).environment == "development")
        #expect(throws: ApprovalProtocolError.wrongToken) {
            try wire.validated(token: ApprovalCrypto.randomToken())
        }
        let wrongVersion = ApprovalWireRequest(
            v: 2, type: "approval", id: "abc123", token: token, request: sampleRequest()
        )
        #expect(throws: ApprovalProtocolError.invalidMessage) {
            try wrongVersion.validated(token: token)
        }
        let wrongID = ApprovalWireRequest(
            v: 1, type: "approval", id: "bad id!", token: token, request: sampleRequest()
        )
        #expect(throws: ApprovalProtocolError.invalidMessage) {
            try wrongID.validated(token: token)
        }
    }

    @Test func macMatchesTheCLIFormat() {
        let token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        let mac = ApprovalCrypto.mac(token: token, id: "abc", decision: "allow-once")
        #expect(mac.count == 64)
        // Same value computed by apps/cli/mcp/desktop-approval.ts (HMAC-SHA256).
        #expect(mac == "7b79696d9bdb41f3c557c1ce2cdd2737a60d4d4e81281eb6dbc9c9cb60f516c3")
        #expect(ApprovalCrypto.mac(token: token, id: "abc", decision: "deny") != mac)
        #expect(ApprovalCrypto.constantTimeEqual("abc", "abc"))
        #expect(!ApprovalCrypto.constantTimeEqual("abc", "abd"))
        #expect(!ApprovalCrypto.constantTimeEqual("abc", "abcd"))
    }
}

final class ShortTempDirectory {
    let root: URL
    let url: URL

    init() throws {
        root = URL(fileURLWithPath: "/tmp")
            .appendingPathComponent("relic-ap-\(UUID().uuidString.prefix(8))", isDirectory: true)
        url = root.appendingPathComponent("desktop", isDirectory: true)
        for directory in [root, url] {
            try FileManager.default.createDirectory(
                at: directory, withIntermediateDirectories: false,
                attributes: [.posixPermissions: 0o700]
            )
        }
    }

    deinit {
        try? FileManager.default.removeItem(at: root)
    }
}

@Suite("Approval socket server")
struct ApprovalSocketServerTests {
    private func desktopDirectory() throws -> ShortTempDirectory {
        try ShortTempDirectory()
    }

    private func sendRequest(
        to server: ApprovalSocketServer,
        id: String = "request1",
        token: String? = nil,
        request: ApprovalPromptRequest = sampleRequest()
    ) throws -> Int32 {
        let fd = try connectUnix(server.socketPath)
        let wire = ApprovalWireRequest(
            v: 1, type: "approval", id: id,
            token: token ?? server.currentToken ?? "", request: request
        )
        var data = try JSONEncoder().encode(wire)
        data.append(0x0a)
        writeAll(fd, data)
        return fd
    }

    @Test func startsPrivateSocketAndSignsTheDecision() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, responder in
            responder.respond(.allowOnce)
        }
        try server.start()
        defer { server.stop() }

        let dirMode = try FileManager.default.attributesOfItem(atPath: directory.path)[.posixPermissions] as? Int
        #expect(dirMode == 0o700)
        let tokenMode = try FileManager.default.attributesOfItem(atPath: server.tokenPath)[.posixPermissions] as? Int
        #expect(tokenMode == 0o600)
        let token = try #require(server.currentToken)
        #expect(token.count == 64)

        let fd = try sendRequest(to: server, id: "request1")
        defer { close(fd) }
        let line = try #require(readLine(fd))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        #expect(json["v"] as? Int == 1)
        #expect(json["type"] as? String == "decision")
        #expect(json["id"] as? String == "request1")
        #expect(json["decision"] as? String == "allow-once")
        #expect(json["mac"] as? String == ApprovalCrypto.mac(token: token, id: "request1", decision: "allow-once"))
    }

    @Test func answersAJobPassInItsOwnVersion() throws {
        let temp = try desktopDirectory()
        let server = ApprovalSocketServer(configuration: .init(directory: temp.url)) { incoming, responder in
            responder.respond(incoming.subject == .pass(samplePass()) ? .allowOnce : .deny)
        }
        try server.start()
        defer { server.stop() }
        let token = try #require(server.currentToken)

        let fd = try connectUnix(server.socketPath)
        defer { close(fd) }
        var data = try JSONEncoder().encode(
            PassWireRequest(v: 4, type: "pass", id: "pass1", token: token, pass: samplePass())
        )
        data.append(0x0a)
        writeAll(fd, data)
        let line = try #require(readLine(fd))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        #expect(json["v"] as? Int == 4)
        #expect(json["decision"] as? String == "allow-once")
        #expect(json["mac"] as? String
            == ApprovalCrypto.mac(token: token, id: "pass1", decision: "allow-once", version: 4))
    }

    @Test func ignoresRequestsWithoutTheToken() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let called = DispatchSemaphore(value: 0)
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, responder in
            called.signal()
            responder.respond(.allowOnce)
        }
        try server.start()
        defer { server.stop() }

        let fd = try sendRequest(to: server, id: "request2", token: String(repeating: "0", count: 64))
        defer { close(fd) }
        #expect(readLine(fd, timeout: 0.5) == nil)
        #expect(called.wait(timeout: .now() + 0.3) == .timedOut)
    }

    @Test func reportsInvalidRequestsWhenTheTokenIsValid() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, responder in
            responder.respond(.allowOnce)
        }
        try server.start()
        defer { server.stop() }

        let fd = try sendRequest(to: server, id: "request3", request: sampleRequest(command: []))
        defer { close(fd) }
        let line = try #require(readLine(fd))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        #expect(json["decision"] as? String == "invalid")
    }

    @Test func cancelsThePromptWhenTheClientDisconnects() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let cancelled = DispatchSemaphore(value: 0)
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, responder in
            responder.setOnCancel { cancelled.signal() }
        }
        try server.start()
        defer { server.stop() }

        let fd = try sendRequest(to: server, id: "request4")
        close(fd)
        #expect(cancelled.wait(timeout: .now() + 30) == .success)
    }

    @Test func sendsTimeoutWhenNobodyAnswers() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, _ in }
        try server.start()
        defer { server.stop() }

        let fd = try sendRequest(
            to: server, id: "request5",
            request: sampleRequest(timeoutMs: 50)
        )
        defer { close(fd) }
        let line = try #require(readLine(fd))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        #expect(json["decision"] as? String == "timeout")
    }

    @Test func anApprovalLineIsAsLongAsTheCLISendsIt() throws {
        let temp = try desktopDirectory()
        let server = ApprovalSocketServer(configuration: .init(directory: temp.url)) { _, responder in
            responder.respond(.allowOnce)
        }
        try server.start()
        defer { server.stop() }
        let wire = ApprovalWireRequest(v: 1, type: "approval", id: "request6", token: server.currentToken ?? "",
                                       request: sampleRequest())
        let json = try JSONEncoder().encode(wire)

        // The CLI counts the line's end too. With it, the first line has 64 KiB and the second one byte more.
        for (length, isAnswered) in [(64 * 1024 - 1, true), (64 * 1024, false)] {
            let fd = try connectUnix(server.socketPath)
            defer { close(fd) }
            writeAll(fd, json + Data(repeating: 0x20, count: length - json.count) + Data([0x0A]))
            #expect((readLine(fd) != nil) == isAnswered)
        }
    }

    @Test func stopRemovesSocketAndToken() throws {
        let temp = try desktopDirectory()
        let directory = temp.url
        let server = ApprovalSocketServer(configuration: .init(directory: directory)) { _, responder in
            responder.respond(.deny)
        }
        try server.start()
        let socketPath = server.socketPath
        let tokenPath = server.tokenPath
        #expect(FileManager.default.fileExists(atPath: socketPath))
        #expect(FileManager.default.fileExists(atPath: tokenPath))
        server.stop()
        #expect(!FileManager.default.fileExists(atPath: socketPath))
        #expect(!FileManager.default.fileExists(atPath: tokenPath))
    }
}
