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
    /// For input that depends on the process: `lateInput` is called once with the process ID, right after
    /// the start. What it returns goes to stdin and is overwritten, and stdin is closed. Nil closes stdin
    /// without writing. The call is over before `run` returns. The request's own `standardInput` isn't used.
    func run(_ request: CommandRequest, lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult
}

/// For a command that prints while it waits for something, so that its lines are needed before it ends.
public protocol CommandStreaming: Sendable {
    /// stdin is /dev/null. The request's own `standardInput` isn't used.
    func start(_ request: CommandRequest) throws -> any RunningCommand
}

public protocol RunningCommand: Sendable {
    var processIdentifier: Int32 { get }
    /// stdout, one element a line, without the line's end. For one reader. Throws `CommandRunnerError`.
    /// A reader that is cancelled, or that goes away together with this command, ends the child.
    var lines: AsyncThrowingStream<Data, any Error> { get }
    /// Status and stderr, once the child has ended. stdout is empty.
    func result() async throws -> CommandResult
    /// SIGTERM before it returns, then SIGKILL after 2 seconds.
    func cancel()
}

/// Runs an executable directly (no shell) with an explicit argument array and environment,
/// bounded output and a hard deadline. stdin is a pipe when there is input, otherwise /dev/null.
public struct ProcessCommandRunner: CommandRunning {
    private static let ignoreSIGPIPE: Void = { signal(SIGPIPE, SIG_IGN) }()

    public init() {
        _ = Self.ignoreSIGPIPE
    }

    public func run(_ request: CommandRequest) async throws -> CommandResult {
        try await runInBackground(request, lateInput: nil)
    }

    public func run(_ request: CommandRequest,
                    lateInput: @escaping @Sendable (Int32) -> Data?) async throws -> CommandResult {
        try await runInBackground(request, lateInput: lateInput)
    }

    private func runInBackground(_ request: CommandRequest,
                                 lateInput: (@Sendable (Int32) -> Data?)?) async throws -> CommandResult {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                continuation.resume(with: Result { try Self.runBlocking(request, lateInput: lateInput) })
            }
        }
    }

    private static func runBlocking(_ request: CommandRequest,
                                    lateInput: (@Sendable (Int32) -> Data?)?) throws -> CommandResult {
        let process = Process()
        process.executableURL = request.executableURL
        process.arguments = request.arguments
        process.environment = request.environment
        process.currentDirectoryURL = request.workingDirectory

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        let stdinPipe: Pipe? = request.standardInput == nil && lateInput == nil ? nil : Pipe()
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

        if let stdinPipe, let lateInput {
            let writer = stdinPipe.fileHandleForWriting
            // On this thread, so that nothing is made for a process after its run ended.
            let input = LateInput(lateInput(pid))
            DispatchQueue.global(qos: .userInitiated).async {
                input.write(to: writer)
                try? writer.close()
            }
        } else if let stdinPipe, let input = request.standardInput {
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

/// The only reference to the bytes, so that they are overwritten in place and not in a copy.
private final class LateInput: @unchecked Sendable {
    /// Used by one thread at a time.
    private var data: Data?

    init(_ data: Data?) { self.data = data }

    func write(to writer: FileHandle) {
        guard data != nil else { return }
        try? writer.write(contentsOf: data!)
        data!.resetBytes(in: 0..<data!.count)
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

final class ProcessState: @unchecked Sendable {
    private let lock = NSLock()
    private var pid: pid_t = 0
    private var exited = false
    private var overflow = false
    private var stopping = false

    func setPID(_ value: pid_t) { lock.lock(); pid = value; lock.unlock() }
    func markExited() { lock.lock(); exited = true; lock.unlock() }
    func markOverflow() { lock.lock(); overflow = true; lock.unlock() }

    var hasExited: Bool { lock.lock(); defer { lock.unlock() }; return exited }
    var overflowed: Bool { lock.lock(); defer { lock.unlock() }; return overflow }

    /// True for the first call only.
    func beginStopping() -> Bool {
        lock.lock(); defer { lock.unlock() }
        defer { stopping = true }
        return !stopping
    }

    /// Signals the child only while it is known to be running, so a recycled PID is never hit.
    func signal(_ signal: Int32) {
        lock.lock(); defer { lock.unlock() }
        guard !exited, pid > 0 else { return }
        kill(pid, signal)
    }
}
