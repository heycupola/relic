import Darwin
import Foundation
import Testing
@testable import RelicDesktopCore

/// Real processes: fixed system utilities and one-line shell scripts, with synthetic output only.
@Suite("Streaming runner")
struct CommandStreamTests {
    private func start(_ script: String, environment: [String: String] = [:], timeout: TimeInterval = 60,
                       limit: Int = 1024) throws -> any RunningCommand {
        try start("/bin/sh", ["-c", script], environment: environment, timeout: timeout, limit: limit)
    }

    private func start(_ tool: String, _ arguments: [String], environment: [String: String] = [:], input: Data? = nil,
                       timeout: TimeInterval = 60, limit: Int = 1024) throws -> any RunningCommand {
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
    private func ends(_ id: Int32, within seconds: TimeInterval = 30) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while kill(id, 0) == 0 {
            guard Date() < end else { return false }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return true
    }

    /// A file that a script waits for, so that the test decides when the script goes on.
    private struct Gate: Sendable {
        private let directory: TempDirectory
        private var file: URL { directory.url.appendingPathComponent("gate") }

        init() throws { directory = try TempDirectory() }

        var environment: [String: String] { ["GATE": file.path] }
        func open() throws { try Data().write(to: file) }

        /// Gives up after about a minute, so that a script whose test died doesn't wait for ever.
        static let wait = #"n=0; while [ ! -e "$GATE" ] && [ "$n" -lt 1200 ]; do /bin/sleep 0.05; n=$((n + 1)); done"#
    }

    @Test func givesEachLineWhenItIsPrinted() async throws {
        let gate = try Gate()
        let command = try start(#"echo one; echo; echo two; \#(Gate.wait); [ -e "$GATE" ] && echo three"#,
                                environment: gate.environment)
        var texts: [String] = []
        for try await line in command.lines {
            texts.append(String(decoding: line, as: UTF8.self))
            // "three" needs the gate, so "two" was read while the child was still running.
            if texts.last == "two" { try gate.open() }
        }
        #expect(texts == ["one", "", "two", "three"])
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
        "while :; do printf xxxxxxxxxxxxxxxx; done",
        "while :; do echo xxxxxxxxxxxxxxxx; done",
        "while :; do echo xxxxxxxxxxxxxxxx >&2; done",
    ])
    func stopsAtTheLimits(_ flood: String) async throws {
        // The flood waits until the first line was read. In one chunk with it, the line would never be given.
        let gate = try Gate()
        let command = try start("echo first; \(Gate.wait); \(flood)", environment: gate.environment)
        var first: String?
        await #expect(throws: CommandRunnerError.outputLimitExceeded) {
            for try await line in command.lines where first == nil {
                first = String(decoding: line, as: UTF8.self)
                try gate.open()
            }
        }
        #expect(first == "first")
        await #expect(throws: CommandRunnerError.outputLimitExceeded) { _ = try await command.result() }
        #expect(await ends(command.processIdentifier))
    }

    @Test(arguments: ["echo one; exec /bin/sleep 600", "trap '' TERM; echo one; while :; do /bin/sleep 1; done"])
    func stopsAtTheDeadline(_ script: String) async throws {
        let began = Date()
        // The line has to be printed and read before the deadline, so a slow machine gets some room.
        let command = try start(script, timeout: 2)
        var lines = 0
        await #expect(throws: CommandRunnerError.timedOut) { for try await _ in command.lines { lines += 1 } }
        #expect(lines == 1)
        await #expect(throws: CommandRunnerError.timedOut) { _ = try await command.result() }
        #expect(Date().timeIntervalSince(began) < 60)
        #expect(await ends(command.processIdentifier))
    }

    @Test func cancelEndsAWaitingChild() async throws {
        for script in ["echo one; exec /bin/sleep 600", "trap '' TERM; echo one; while :; do /bin/sleep 1; done"] {
            let command = try start(script, timeout: 600)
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
        let command = try start("echo one; exec /bin/sleep 600", timeout: 600)
        let (lines, seen) = AsyncStream<Void>.makeStream()
        let reader = Task {
            defer { seen.finish() }
            for try await _ in command.lines { seen.yield() }
        }
        for await _ in lines { break }
        #expect(kill(command.processIdentifier, 0) == 0)
        reader.cancel()
        try await reader.value
        // The status of a child that a signal ended is the signal's number. SIGKILL would come 2 seconds later.
        #expect(try await command.result() == CommandResult(status: SIGTERM))
        #expect(await ends(command.processIdentifier))
    }

    @Test func aReaderThatGoesAwayEndsTheChild() async throws {
        var id: Int32 = 0
        do {
            let command = try start("echo one; exec /bin/sleep 600", timeout: 600)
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
        let script = "( for ((n = 3; n < 255; n++)); do eval \"exec $n>&-\"; done; exec /bin/sleep 60 ) & echo one"
        let command = try start("/bin/bash", ["-c", script], timeout: 60)
        #expect(try await texts(command) == ["one"])
        #expect(try await command.result().status == 0)
        #expect(Date().timeIntervalSince(began) < 30)
    }

    @Test func launchFailureIsReported() {
        #expect(throws: CommandRunnerError.launchFailed) { _ = try start("/nonexistent/relic", []) }
    }
}
