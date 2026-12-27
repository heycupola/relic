import CryptoKit
import Darwin
import Foundation
import Testing
@testable import RelicDesktopCore

/// Creates throwaway synthetic files in a private temporary directory. Nothing is executed.
final class TempDirectory: Sendable {
    let url: URL

    init() throws {
        guard let canonical = realpath(NSTemporaryDirectory(), nil) else { throw CocoaError(.fileNoSuchFile) }
        let base = URL(fileURLWithPath: String(cString: canonical))
        free(canonical)
        url = base.appendingPathComponent("relic-desktop-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    func file(_ name: String, contents: String = "#!/bin/false\n", mode: Int = 0o755) throws -> String {
        let path = url.appendingPathComponent(name).path
        try Data(contents.utf8).write(to: URL(fileURLWithPath: path))
        try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: path)
        return path
    }
}

@Suite("Executable trust")
struct ExecutableValidatorTests {
    let validator = ExecutableValidator()

    @Test(arguments: ["relic", "./relic", "bin/relic", "~/bin/relic"])
    func rejectsRelativePaths(_ path: String) {
        #expect(throws: ExecutableTrustError.notAbsolute) { try validator.validate(path: path) }
    }

    @Test(arguments: ["/usr/../bin/relic", "/usr/./bin/relic", "/usr//bin/relic", "/usr/bin/", "/", "/usr/~x/relic", "/usr/bin/re\nlic"])
    func rejectsUnsafeComponents(_ path: String) {
        #expect(throws: ExecutableTrustError.unsafePathComponents) { try validator.validate(path: path) }
    }

    @Test func acceptsOwnedExecutableAndPinsHash() throws {
        let dir = try TempDirectory()
        let contents = "#!/bin/false\n# synthetic\n"
        let path = try dir.file("relic", contents: contents)
        let validated = try validator.validate(path: path)
        #expect(validated.resolvedPath == path)
        #expect(validated.sha256 == SHA256.hash(data: Data(contents.utf8)).map { String(format: "%02x", $0) }.joined())
        #expect(try validator.verify(validated) == validated)
    }

    @Test func resolvesSymlinksAndDetectsChanges() throws {
        let dir = try TempDirectory()
        let target = try dir.file("relic-real")
        let link = dir.url.appendingPathComponent("relic").path
        try FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: target)
        let trusted = try validator.validate(path: link)
        #expect(trusted.configuredPath == link)
        #expect(trusted.resolvedPath == target)

        try Data("#!/bin/false\n# changed\n".utf8).write(to: URL(fileURLWithPath: target))
        #expect(throws: ExecutableTrustError.changedSinceTrusted) { try validator.verify(trusted) }

        let other = try dir.file("relic-other")
        try FileManager.default.removeItem(atPath: link)
        try FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: other)
        #expect(throws: ExecutableTrustError.changedSinceTrusted) { try validator.verify(trusted) }
    }

    @Test func rejectsUnsafeFiles() throws {
        let dir = try TempDirectory()
        #expect(throws: ExecutableTrustError.notFound) { try validator.validate(path: dir.url.appendingPathComponent("missing").path) }
        #expect(throws: ExecutableTrustError.notRegularFile) { try validator.validate(path: dir.url.path) }
        #expect(throws: ExecutableTrustError.notExecutable) { try validator.validate(path: try dir.file("plain", mode: 0o644)) }
        let worldWritable = try dir.file("ww", mode: 0o757)
        #expect(throws: ExecutableTrustError.writableByOthers(worldWritable)) { try validator.validate(path: worldWritable) }
        let setuid = try dir.file("suid", mode: 0o4755)
        #expect(throws: ExecutableTrustError.setIDBit) { try validator.validate(path: setuid) }
        #expect(throws: ExecutableTrustError.tooLarge) {
            try ExecutableValidator(maxFileSize: 4).validate(path: try dir.file("big"))
        }
    }

    @Test func rejectsWritableDirectoriesAndForeignOwners() throws {
        let dir = try TempDirectory()
        let path = try dir.file("relic")
        try FileManager.default.setAttributes([.posixPermissions: 0o777], ofItemAtPath: dir.url.path)
        #expect(throws: ExecutableTrustError.writableByOthers(dir.url.path)) { try validator.validate(path: path) }
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.url.path)

        let stranger = ExecutableValidator(currentUID: 4242)
        #expect(throws: ExecutableTrustError.unsafeOwner(path)) { try stranger.validate(path: path) }
    }
}

@Suite("Sanitized environment")
struct SanitizedEnvironmentTests {
    @Test func buildsAllowlistOnly() {
        let env = SanitizedEnvironment.make(
            executable: Fixtures.executable, home: "/Users/tester", user: "tester",
            temporaryDirectory: "/private/tmp/t/", isTrustedDirectory: { _ in true }
        )
        #expect(Set(env.keys) == ["HOME", "USER", "LOGNAME", "PATH", "LANG", "TERM", "NO_COLOR", "FORCE_COLOR", "TMPDIR", "RELIC_TELEMETRY"])
        #expect(env["RELIC_TELEMETRY"] == "false")
        #expect(env["PATH"] == "/opt/example/bin:/opt/example/libexec:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
        #expect(env["HOME"] == "/Users/tester")
    }

    @Test func dropsUntrustedPathEntriesAndBadTmp() {
        let env = SanitizedEnvironment.make(
            executable: Fixtures.executable, home: "/h", user: "u", temporaryDirectory: "relative",
            isTrustedDirectory: { $0.hasPrefix("/usr") || $0 == "/bin" }
        )
        #expect(env["PATH"] == "/usr/local/bin:/usr/bin:/bin:/usr/sbin")
        #expect(env["TMPDIR"] == nil)
    }

    @Test func currentEnvironmentNeverInheritsTokens() {
        setenv("RELIC_API_KEY", "synthetic-token", 1)
        setenv("DEV", "true", 1)
        defer { unsetenv("RELIC_API_KEY"); unsetenv("DEV") }
        let env = SanitizedEnvironment.current(for: Fixtures.executable)
        #expect(env["RELIC_API_KEY"] == nil)
        #expect(env["DEV"] == nil)
        #expect(!env.values.contains("synthetic-token"))
    }
}

/// Exercises the real runner against fixed system utilities with synthetic input only.
@Suite("Process runner")
struct ProcessRunnerTests {
    let runner = ProcessCommandRunner()

    private func request(_ tool: String, _ args: [String] = [], stdin: Data? = nil, env: [String: String] = [:],
                         timeout: TimeInterval = 60, limit: Int = 1024) -> CommandRequest {
        CommandRequest(executableURL: URL(fileURLWithPath: tool), arguments: args, environment: env,
                       standardInput: stdin, timeout: timeout, stdoutLimit: limit, stderrLimit: limit)
    }

    @Test func passesStdinAndCapturesStdout() async throws {
        let payload = Data(#"{"kind":"secret","name":"synthetic"}"#.utf8)
        let result = try await runner.run(request("/bin/cat", stdin: payload))
        #expect(result.status == 0)
        #expect(result.stdout == payload)
    }

    @Test func usesExactlyTheGivenEnvironmentAndWorkingDirectory() async throws {
        let result = try await runner.run(request("/usr/bin/env", env: ["ONLY": "this"]))
        #expect(String(decoding: result.stdout, as: UTF8.self) == "ONLY=this\n")
        let cwd = try await runner.run(request("/bin/pwd"))
        #expect(String(decoding: cwd.stdout, as: UTF8.self) == "/\n")
    }

    @Test func reportsExitStatusAndStderr() async throws {
        let result = try await runner.run(request("/bin/ls", ["/nonexistent-relic-desktop-test"]))
        #expect(result.status != 0)
        #expect(!result.stderr.isEmpty)
    }

    @Test func stopsOnOutputLimit() async {
        await #expect(throws: CommandRunnerError.outputLimitExceeded) {
            try await runner.run(request("/usr/bin/yes", limit: 4096))
        }
    }

    @Test func stopsOnTimeout() async {
        let start = Date()
        await #expect(throws: CommandRunnerError.timedOut) {
            try await runner.run(request("/bin/sleep", ["600"], timeout: 0.3))
        }
        #expect(Date().timeIntervalSince(start) < 60)
    }

    @Test func childThatIgnoresStdinDoesNotHang() async throws {
        let result = try await runner.run(request("/usr/bin/true", stdin: Data(repeating: 0x61, count: 512 * 1024)))
        #expect(result.status == 0)
    }

    @Test func launchFailureIsReported() async {
        await #expect(throws: CommandRunnerError.launchFailed) {
            try await runner.run(request("/nonexistent/relic"))
        }
    }

    // MARK: Late input

    /// Counts the calls and keeps the process IDs.
    private final class Calls: @unchecked Sendable {
        private let lock = NSLock()
        private var ids: [Int32] = []
        func add(_ id: Int32) { lock.withLock { ids.append(id) } }
        var all: [Int32] { lock.withLock { ids } }
    }

    @Test func lateInputIsMadeFromTheRunningProcess() async throws {
        let calls = Calls()
        // The shell prints its own process ID, then what it reads until stdin is closed.
        let result = try await runner.run(request("/bin/sh", ["-c", "echo $$; exec cat"])) { processID in
            calls.add(processID)
            return Data("for \(processID)".utf8)
        }
        let id = try #require(calls.all.first)
        #expect(calls.all == [id])
        #expect(result.status == 0)
        #expect(String(decoding: result.stdout, as: UTF8.self) == "\(id)\nfor \(id)")
    }

    @Test func noLateInputClosesStdin() async throws {
        // The request's own input is not a second source.
        let result = try await runner.run(request("/bin/cat", stdin: Data("unused".utf8))) { _ in nil }
        #expect(result == CommandResult(status: 0))
    }

    @Test func aRunWithLateInputHasTheSameLimits() async throws {
        let input: @Sendable (Int32) -> Data? = { _ in Data("x".utf8) }
        let start = Date()
        await #expect(throws: CommandRunnerError.timedOut) {
            try await runner.run(request("/bin/sleep", ["600"], timeout: 0.3), lateInput: input)
        }
        await #expect(throws: CommandRunnerError.timedOut) {
            try await runner.run(request("/bin/sh", ["-c", "trap '' TERM; while :; do /bin/sleep 1; done"], timeout: 0.3),
                                 lateInput: input)
        }
        #expect(Date().timeIntervalSince(start) < 60)
        await #expect(throws: CommandRunnerError.outputLimitExceeded) {
            try await runner.run(request("/usr/bin/yes", limit: 4096), lateInput: input)
        }
        let environment = try await runner.run(request("/usr/bin/env", env: ["ONLY": "this"]), lateInput: input)
        #expect(String(decoding: environment.stdout, as: UTF8.self) == "ONLY=this\n")
        let unread = try await runner.run(request("/usr/bin/true")) { _ in Data(repeating: 0x61, count: 512 * 1024) }
        #expect(unread.status == 0)
    }

    @Test func nothingIsMadeForAProcessThatDidntStart() async {
        let calls = Calls()
        await #expect(throws: CommandRunnerError.launchFailed) {
            try await runner.run(request("/nonexistent/relic")) { calls.add($0); return nil }
        }
        #expect(calls.all.isEmpty)
    }
}
