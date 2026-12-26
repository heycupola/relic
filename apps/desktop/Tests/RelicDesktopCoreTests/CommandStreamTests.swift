import Darwin
import Foundation
import Testing
@testable import RelicDesktopCore

/// Real processes: fixed system utilities and one-line shell scripts, with synthetic output only.
@Suite("Streaming runner")
struct CommandStreamTests {
    private func start(_ script: String, timeout: TimeInterval = 10, limit: Int = 1024) throws -> any RunningCommand {
        try start("/bin/sh", ["-c", script], timeout: timeout, limit: limit)
    }

    private func start(_ tool: String, _ arguments: [String], environment: [String: String] = [:], input: Data? = nil,
                       timeout: TimeInterval = 10, limit: Int = 1024) throws -> any RunningCommand {
        try ProcessCommandRunner().start(CommandRequest(
            executableURL: URL(fileURLWithPath: tool), arguments: arguments, environment: environment,
            standardInput: input, timeout: timeout, stdoutLimit: limit, stderrLimit: limit))
    }

    private func texts(_ command: any RunningCommand) async throws -> [String] {
        var texts: [String] = []
        for try await line in command.lines { texts.append(String(decoding: line, as: UTF8.self)) }
        return texts
    }

    /// Whether the process is gone within the time.
    private func ends(_ id: Int32, within seconds: TimeInterval = 5) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while kill(id, 0) == 0 {
            guard Date() < end else { return false }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return true
    }

    @Test func givesEachLineWhenItIsPrinted() async throws {
        let command = try start("echo one; echo; echo two; /bin/sleep 1; echo three")
        var lines: [(text: String, at: Date)] = []
        for try await line in command.lines { lines.append((String(decoding: line, as: UTF8.self), Date())) }
        #expect(lines.map(\.text) == ["one", "", "two", "three"])
        #expect(try #require(lines.last).at.timeIntervalSince(lines[2].at) > 0.5)
        #expect(try await command.result() == CommandResult(status: 0))
    }

    @Test func givesALastLineWithoutAnEnd() async throws {
        #expect(try await texts(start("printf 'one\\ntwo'")) == ["one", "two"])
        #expect(try await texts(start("printf 'a'; /bin/sleep 0.2; printf 'b\\n'")) == ["ab"])
        #expect(try await texts(start("exit 0")) == [])
    }

    @Test func givesStatusAndStderrSeparately() async throws {
        let command = try start("echo out; echo problem >&2; exit 3")
        #expect(try await texts(command) == ["out"])
        let expected = CommandResult(status: 3, stderr: Data("problem\n".utf8))
        #expect(try await command.result() == expected)
        // Asking again gives the same.
        #expect(try await command.result() == expected)
    }

    @Test func hasNoInputAndExactlyTheGivenEnvironment() async throws {
        let command = try start("/bin/cat", [], input: Data("unused".utf8))
        #expect(try await texts(command) == [])
        #expect(try await command.result().status == 0)
        #expect(try await texts(start("/usr/bin/env", [], environment: ["ONLY": "this"])) == ["ONLY=this"])
        #expect(try await texts(start("/bin/pwd", [])) == ["/"])
    }

    @Test(arguments: [
        "echo first; /bin/sleep 0.2; while :; do printf xxxxxxxxxxxxxxxx; done",
        "echo first; /bin/sleep 0.2; while :; do echo xxxxxxxxxxxxxxxx; done",
        "echo first; /bin/sleep 0.2; while :; do echo xxxxxxxxxxxxxxxx >&2; done",
    ])
    func stopsAtTheLimits(_ script: String) async throws {
        let command = try start(script)
        var first: String?
        await #expect(throws: CommandRunnerError.outputLimitExceeded) {
            for try await line in command.lines { first = first ?? String(decoding: line, as: UTF8.self) }
        }
        #expect(first == "first")
        await #expect(throws: CommandRunnerError.outputLimitExceeded) { _ = try await command.result() }
        #expect(await ends(command.processIdentifier))
    }

    @Test func stopsAtTheDeadline() async throws {
        for script in ["echo one; exec /bin/sleep 30", "trap '' TERM; echo one; while :; do /bin/sleep 1; done"] {
            let began = Date()
            let command = try start(script, timeout: 0.5)
            var lines = 0
            await #expect(throws: CommandRunnerError.timedOut) { for try await _ in command.lines { lines += 1 } }
            #expect(lines == 1)
            await #expect(throws: CommandRunnerError.timedOut) { _ = try await command.result() }
            #expect(Date().timeIntervalSince(began) < 6)
            #expect(await ends(command.processIdentifier, within: 1))
        }
    }

    @Test func cancelEndsAWaitingChild() async throws {
        for script in ["echo one; exec /bin/sleep 30", "trap '' TERM; echo one; while :; do /bin/sleep 1; done"] {
            let command = try start(script, timeout: 60)
            var lines = 0
            for try await _ in command.lines {
                lines += 1
                #expect(kill(command.processIdentifier, 0) == 0)
                command.cancel()
                command.cancel()
            }
            #expect(lines == 1)
            #expect(await ends(command.processIdentifier))
            #expect(try await command.result().status != 0)
        }
    }

    @Test func cancelAfterTheEndDoesNothing() async throws {
        let command = try start("echo one")
        #expect(try await texts(command) == ["one"])
        let result = try await command.result()
        command.cancel()
        command.cancel()
        #expect(try await command.result() == result)
        #expect(result.status == 0)
    }

    @Test func aCancelledReaderEndsTheChild() async throws {
        let command = try start("exec /bin/sleep 30", timeout: 60)
        let reader = Task { for try await _ in command.lines {} }
        try await Task.sleep(for: .milliseconds(100))
        #expect(kill(command.processIdentifier, 0) == 0)
        reader.cancel()
        try await reader.value
        // By SIGTERM, so before the SIGKILL.
        #expect(await ends(command.processIdentifier, within: 1.5))
    }

    @Test func aReaderThatGoesAwayEndsTheChild() async throws {
        var id: Int32 = 0
        do {
            let command = try start("echo one; exec /bin/sleep 30", timeout: 60)
            id = command.processIdentifier
            for try await _ in command.lines { break }
        }
        #expect(id > 0)
        #expect(await ends(id))
    }

    /// The child is over, and something that it started still has its stdout.
    @Test func aGrandchildDoesNotHangTheReader() async throws {
        let began = Date()
        // It gives up every other descriptor. On Linux, Foundation passes one on that tells it about the end.
        let script = "( for ((n = 3; n < 255; n++)); do eval \"exec $n>&-\"; done; exec /bin/sleep 8 ) & echo one"
        let command = try start("/bin/bash", ["-c", script], timeout: 60)
        #expect(try await texts(command) == ["one"])
        #expect(try await command.result().status == 0)
        #expect(Date().timeIntervalSince(began) < 6)
    }

    @Test func launchFailureIsReported() {
        #expect(throws: CommandRunnerError.launchFailed) { _ = try start("/nonexistent/relic", []) }
    }
}
