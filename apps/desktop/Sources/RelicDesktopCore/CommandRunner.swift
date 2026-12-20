import Darwin
import Foundation

public struct CommandRequest: Sendable, Equatable {
    public var executableURL: URL
    public var arguments: [String]
    public var environment: [String: String]
    public var workingDirectory: URL
    public var standardInput: Data?
    public var timeout: TimeInterval
    public var stdoutLimit: Int
    public var stderrLimit: Int

    public init(executableURL: URL, arguments: [String], environment: [String: String],
                workingDirectory: URL = URL(fileURLWithPath: "/"), standardInput: Data? = nil,
                timeout: TimeInterval, stdoutLimit: Int, stderrLimit: Int) {
        self.executableURL = executableURL
        self.arguments = arguments
        self.environment = environment
        self.workingDirectory = workingDirectory
        self.standardInput = standardInput
        self.timeout = timeout
        self.stdoutLimit = stdoutLimit
        self.stderrLimit = stderrLimit
    }
}

public struct CommandResult: Sendable, Equatable {
    public var status: Int32
    public var stdout: Data
    public var stderr: Data

    public init(status: Int32, stdout: Data = Data(), stderr: Data = Data()) {
        self.status = status
        self.stdout = stdout
        self.stderr = stderr
    }
}

public enum CommandRunnerError: Error, Equatable, Sendable {
    case launchFailed
    case timedOut
    case outputLimitExceeded
}

public protocol CommandRunning: Sendable {
    func run(_ request: CommandRequest) async throws -> CommandResult
}

/// Runs an executable directly (no shell) with an explicit argument array and environment,
/// bounded output and a hard deadline. stdin is a pipe when data is provided, otherwise /dev/null.
public struct ProcessCommandRunner: CommandRunning {
    private static let ignoreSIGPIPE: Void = { signal(SIGPIPE, SIG_IGN) }()

    public init() {
        _ = Self.ignoreSIGPIPE
    }

    public func run(_ request: CommandRequest) async throws -> CommandResult {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                continuation.resume(with: Result { try Self.runBlocking(request) })
            }
        }
    }

    static func runBlocking(_ request: CommandRequest) throws -> CommandResult {
        let process = Process()
        process.executableURL = request.executableURL
        process.arguments = request.arguments
        process.environment = request.environment
        process.currentDirectoryURL = request.workingDirectory

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        let stdinPipe: Pipe? = request.standardInput == nil ? nil : Pipe()
        process.standardOutput = stdoutPipe
        process.standardError = stderrPipe
        process.standardInput = stdinPipe ?? FileHandle.nullDevice

        let exited = DispatchSemaphore(value: 0)
        let state = ProcessState()
        process.terminationHandler = { _ in
            state.markExited()
            exited.signal()
        }

        do {
            try process.run()
        } catch {
            throw CommandRunnerError.launchFailed
        }
        let pid = process.processIdentifier
        state.setPID(pid)

        let stdout = BoundedBuffer(limit: request.stdoutLimit)
        let stderr = BoundedBuffer(limit: request.stderrLimit)
        let readers = DispatchGroup()
        for (handle, buffer) in [(stdoutPipe.fileHandleForReading, stdout), (stderrPipe.fileHandleForReading, stderr)] {
            readers.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                defer { readers.leave() }
                while let chunk = try? handle.read(upToCount: 64 * 1024), !chunk.isEmpty {
                    if !buffer.append(chunk) {
                        state.markOverflow()
                        state.signal(SIGKILL)
                    }
                }
            }
        }

        if let stdinPipe, let input = request.standardInput {
            let writer = stdinPipe.fileHandleForWriting
            DispatchQueue.global(qos: .userInitiated).async {
                try? writer.write(contentsOf: input)
                try? writer.close()
            }
        }

        var timedOut = false
        if exited.wait(timeout: .now() + request.timeout) == .timedOut {
            timedOut = true
            state.signal(SIGTERM)
            if exited.wait(timeout: .now() + 1.5) == .timedOut {
                state.signal(SIGKILL)
                _ = exited.wait(timeout: .now() + 2)
            }
        }
        // A grandchild holding the pipes open must not hang the caller.
        _ = readers.wait(timeout: .now() + 2)

        if timedOut || !state.hasExited { throw CommandRunnerError.timedOut }
        if state.overflowed { throw CommandRunnerError.outputLimitExceeded }
        return CommandResult(status: process.terminationStatus, stdout: stdout.data, stderr: stderr.data)
    }
}

final class BoundedBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = Data()
    private var overflowed = false
    let limit: Int

    init(limit: Int) { self.limit = limit }

    /// Appends unless the limit would be exceeded; returns false once the limit is crossed.
    func append(_ chunk: Data) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard !overflowed, storage.count + chunk.count <= limit else {
            overflowed = true
            return false
        }
        storage.append(chunk)
        return true
    }

    var data: Data {
        lock.lock(); defer { lock.unlock() }
        return storage
    }
}

private final class ProcessState: @unchecked Sendable {
    private let lock = NSLock()
    private var pid: pid_t = 0
    private var exited = false
    private var overflow = false

    func setPID(_ value: pid_t) { lock.lock(); pid = value; lock.unlock() }
    func markExited() { lock.lock(); exited = true; lock.unlock() }
    func markOverflow() { lock.lock(); overflow = true; lock.unlock() }

    var hasExited: Bool { lock.lock(); defer { lock.unlock() }; return exited }
    var overflowed: Bool { lock.lock(); defer { lock.unlock() }; return overflow }

    /// Signals the child only while it is known to be running, so a recycled PID is never hit.
    func signal(_ signal: Int32) {
        lock.lock(); defer { lock.unlock() }
        guard !exited, pid > 0 else { return }
        kill(pid, signal)
    }
}
