import Darwin
import Foundation

extension ProcessCommandRunner: CommandStreaming {
    public func start(_ request: CommandRequest) throws -> any RunningCommand {
        let (lines, output) = AsyncThrowingStream<Data, any Error>.makeStream()
        let child = StreamedChild(request, output: output)
        try child.launch()
        output.onTermination = { reason in
            if case .cancelled = reason { child.cancel() }
        }
        return StreamedCommand(child: child, lines: lines)
    }
}

/// Holds the lines apart from the child: the child lives until it ended, and would keep a stream alive
/// that nobody reads any more.
private struct StreamedCommand: RunningCommand {
    let child: StreamedChild
    let lines: AsyncThrowingStream<Data, any Error>

    var processIdentifier: Int32 { child.processIdentifier }
    func result() async throws -> CommandResult { try await child.result() }
    func cancel() { child.cancel() }
}

/// Reads with dispatch sources, so that no thread waits while the command does.
private final class StreamedChild: @unchecked Sendable {
    private typealias Outcome = Result<CommandResult, CommandRunnerError>

    private let process = Process()
    private let stdoutPipe = Pipe()
    private let stderrPipe = Pipe()
    private let state = ProcessState()
    private let timeout: TimeInterval
    private let stdoutLimit: Int
    private let output: AsyncThrowingStream<Data, any Error>.Continuation
    private let stderr: BoundedBuffer
    private let queue = DispatchQueue(label: "com.withrelic.desktop.command", qos: .userInitiated)

    // Used on `queue` only.
    private var readers: [any DispatchSourceRead] = []
    private var openPipes = 0
    private var stdoutCount = 0
    private var unfinishedLine = Data()
    private var deadline: DispatchWorkItem?
    private var failure: CommandRunnerError?
    private var outcome: Outcome?
    private var waiting: [CheckedContinuation<Outcome, Never>] = []

    init(_ request: CommandRequest, output: AsyncThrowingStream<Data, any Error>.Continuation) {
        timeout = request.timeout
        stdoutLimit = request.stdoutLimit
        stderr = BoundedBuffer(limit: request.stderrLimit)
        self.output = output
        process.executableURL = request.executableURL
        process.arguments = request.arguments
        process.environment = request.environment
        process.currentDirectoryURL = request.workingDirectory
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = stdoutPipe
        process.standardError = stderrPipe
    }

    var processIdentifier: Int32 { process.processIdentifier }

    func launch() throws(CommandRunnerError) {
        process.terminationHandler = { [self] _ in
            state.markExited()
            queue.async { self.childExited() }
        }
        do {
            // On the queue, so that the reading starts before the child's end is handled.
            try queue.sync {
                try Self.withTerminationAllowed { try process.run() }
                state.setPID(process.processIdentifier)
                follow()
            }
        } catch {
            process.terminationHandler = nil
            throw .launchFailed
        }
    }

    /// Dispatch's threads can block signals, and a child starts with the mask of the thread that made it. It
    /// would never see the SIGTERM, which is the only signal it gets when the app quits.
    private static func withTerminationAllowed(_ body: () throws -> Void) rethrows {
        var termination = sigset_t(), previous = sigset_t()
        sigemptyset(&termination)
        sigaddset(&termination, SIGTERM)
        pthread_sigmask(SIG_UNBLOCK, &termination, &previous)
        defer { pthread_sigmask(SIG_SETMASK, &previous, nil) }
        try body()
    }

    func result() async throws(CommandRunnerError) -> CommandResult {
        let outcome = await withCheckedContinuation { continuation in
            queue.async {
                if let outcome = self.outcome { continuation.resume(returning: outcome) } else { self.waiting.append(continuation) }
            }
        }
        return try outcome.get()
    }

    /// The first signal is sent right here: the app can be about to quit.
    func cancel() {
        stop(killingAfter: 2)
    }

    private func stop(killingAfter grace: TimeInterval) {
        guard state.beginStopping() else { return }
        state.signal(SIGTERM)
        queue.asyncAfter(deadline: .now() + grace) { [self] in
            guard outcome == nil else { return }
            state.signal(SIGKILL)
            queue.asyncAfter(deadline: .now() + 2) { self.finish() }
        }
    }

    private func follow() {
        read(stdoutPipe.fileHandleForReading) { [self] chunk in
            stdoutCount += chunk.count
            // A line can't be longer than all of stdout, so this is its limit too.
            guard stdoutCount <= stdoutLimit else { return false }
            splitLines(chunk)
            return true
        } atEnd: { [self] in
            finishLines()
        }
        read(stderrPipe.fileHandleForReading) { [self] chunk in stderr.append(chunk) } atEnd: {}

        let deadline = DispatchWorkItem { [self] in
            guard outcome == nil, !state.hasExited else { return }
            fail(.timedOut)
            stop(killingAfter: 1.5)
        }
        self.deadline = deadline
        queue.asyncAfter(deadline: .now() + timeout, execute: deadline)
    }

    /// `take` returns false once the limit is crossed.
    private func read(_ handle: FileHandle, take: @escaping (Data) -> Bool, atEnd: @escaping () -> Void) {
        let descriptor = handle.fileDescriptor
        // Everything that is there is read at once, because the end can come in one event with the last bytes.
        _ = fcntl(descriptor, F_SETFL, fcntl(descriptor, F_GETFL) | O_NONBLOCK)
        let source = DispatchSource.makeReadSource(fileDescriptor: descriptor, queue: queue)
        source.setEventHandler { [self] in
            var buffer = Data(count: 64 * 1024)
            while true {
                let count = buffer.withUnsafeMutableBytes { Darwin.read(descriptor, $0.baseAddress, $0.count) }
                if count < 0, errno == EINTR { continue }
                if count < 0, errno == EAGAIN { return }
                guard count > 0 else { break }
                if !take(buffer.prefix(count)) {
                    fail(.outputLimitExceeded)
                    state.signal(SIGKILL)
                }
            }
            source.cancel()
            atEnd()
            openPipes -= 1
            if openPipes == 0, state.hasExited { finish() }
        }
        source.setCancelHandler { try? handle.close() }
        openPipes += 1
        readers.append(source)
        source.resume()
    }

    private func splitLines(_ chunk: Data) {
        guard failure == nil else { return }
        var rest = chunk
        while let end = rest.firstIndex(of: 0x0A) {
            output.yield(unfinishedLine + rest[..<end])
            unfinishedLine = Data()
            rest = rest[(end + 1)...]
        }
        unfinishedLine.append(rest)
    }

    private func finishLines() {
        if failure == nil, !unfinishedLine.isEmpty { output.yield(unfinishedLine) }
        unfinishedLine = Data()
        output.finish()
    }

    private func fail(_ error: CommandRunnerError) {
        guard failure == nil else { return }
        failure = error
        output.finish(throwing: error)
    }

    private func childExited() {
        if openPipes == 0 { return finish() }
        // A grandchild holding the pipes open must not hang the caller.
        queue.asyncAfter(deadline: .now() + 2) { self.finish() }
    }

    private func finish() {
        guard outcome == nil else { return }
        // Not even SIGKILL ended it.
        if !state.hasExited { fail(.timedOut) }
        finishLines()
        let outcome: Outcome = failure.map { .failure($0) }
            ?? .success(CommandResult(status: process.terminationStatus, stderr: stderr.data))
        self.outcome = outcome
        for reader in readers where !reader.isCancelled { reader.cancel() }
        readers = []
        deadline?.cancel()
        deadline = nil
        process.terminationHandler = nil
        for continuation in waiting { continuation.resume(returning: outcome) }
        waiting = []
    }
}
