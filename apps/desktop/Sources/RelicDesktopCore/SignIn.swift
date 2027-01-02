import Foundation

/// What the person needs to approve a sign-in in the browser, or to unlock the CLI from another device. The
/// device code of a sign-in, and the key pair of a request to another device, stay with the CLI.
public struct SignInCode: Equatable, Sendable {
    /// To compare with the one in the browser, or to type on the other device.
    public let userCode: String
    public let page: URL
    public let expiresAt: Date

    public init(userCode: String, page: URL, expiresAt: Date) {
        self.userCode = userCode
        self.page = page
        self.expiresAt = expiresAt
    }
}

/// A command that shows a code, waits until somebody answers elsewhere, and prints a line of JSON for each.
struct WaitingCommand: Sendable {
    let step: SessionStep
    let arguments: [String]
    /// The status of the line with the code, and of the last one.
    let waiting: String
    let done: String
    let userCode: @Sendable (WaitingLine) -> String?
    let page: @Sendable (WaitingLine) -> String?
    /// What the code running out means, and the CLI's own codes for how the wait can end.
    let expired: VaultError
    let endings: [String: VaultError]

    static let signIn = WaitingCommand(
        step: .signIn, arguments: SessionArguments.signIn, waiting: "pending", done: "logged_in",
        userCode: { $0.userCode }, page: { $0.verificationUriComplete }, expired: .signInExpired,
        endings: ["login_denied": .signInDenied, "login_expired": .signInExpired]
    )
    static let unlockWithDevice = WaitingCommand(
        step: .unlockWithDevice, arguments: SessionArguments.unlockWithDevice, waiting: "waiting", done: "unlocked",
        userCode: { $0.code }, page: { $0.url }, expired: .deviceRequestExpired, endings: [:]
    )
}

/// The union of what the two commands print.
struct WaitingLine: Decodable, Sendable {
    let status: String
    let userCode: String?
    let verificationUriComplete: String?
    let code: String?
    let url: String?
    let expiresAt: Moment?

    /// A date as text, or as milliseconds.
    struct Moment: Decodable, Sendable {
        let date: Date?

        init(from decoder: any Decoder) throws {
            let container = try decoder.singleValueContainer()
            if let text = try? container.decode(String.self) {
                date = try? CLIDocument.date(text)
            } else {
                date = Date(timeIntervalSince1970: try container.decode(Double.self) / 1000)
            }
        }
    }
}

extension RelicCLIClient {
    public func signIn() -> AsyncThrowingStream<SignInCode, any Error> { codes(of: .signIn) }

    public func unlockWithDevice() -> AsyncThrowingStream<SignInCode, any Error> { codes(of: .unlockWithDevice) }

    private func codes(of kind: WaitingCommand) -> AsyncThrowingStream<SignInCode, any Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    try await waitForEnd(of: kind) { continuation.yield($0) }
                    continuation.finish()
                } catch VaultError.unsupportedCLI {
                    sessionSupport.refuse(kind.step, trusted)
                    continuation.finish(throwing: VaultError.unsupportedCLI)
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private func waitForEnd(of kind: WaitingCommand, _ show: (SignInCode) -> Void) async throws(VaultError) {
        guard !Task.isCancelled else { return }
        let request = try request(kind.arguments, timeout: limits.signInTimeout, outputLimit: limits.signInOutputLimit)
        let command: any RunningCommand
        do {
            command = try streamer.start(request)
        } catch {
            throw .launchFailed
        }
        let limit = SignInLimit(command)
        defer { limit.remove() }
        do {
            try await withTaskCancellationHandler {
                try await follow(command, kind, limit, show)
            } onCancel: {
                command.cancel()
            }
        } catch {
            // Nothing after an ended child.
            command.cancel()
            switch error {
            case let error as VaultError: throw error
            case CommandRunnerError.timedOut: throw .timedOut
            case CommandRunnerError.outputLimitExceeded: throw .outputTooLarge
            default: throw .invalidOutput
            }
        }
    }

    private func follow(_ command: any RunningCommand, _ kind: WaitingCommand, _ limit: SignInLimit,
                        _ show: (SignInCode) -> Void) async throws {
        var answers = WaitingAnswers(kind: kind)
        // The stored session is checked, then a code is asked for.
        limit.set(limits.timeout(requests: 2), .timedOut)
        for try await line in command.lines {
            if let code = try answers.read(line, page: signInPage) {
                limit.set(code.expiresAt.timeIntervalSinceNow + limits.signInGrace, kind.expired)
                show(code)
            } else if answers.isComplete {
                limit.set(limits.overheadTimeout, .timedOut)
            }
        }
        let result = try await command.result()
        if let error = limit.reached { throw error }
        try answers.requireDone(result)
    }
}

/// Reads what such a command prints: at most a code and then one last document, each on a line of its own.
private struct WaitingAnswers {
    private enum State {
        case start
        case waiting
        case done
        case failed(Data)
        /// An older CLI can print its refusal of the option over several lines.
        case refusing(Data)
    }

    private static let maxLineBytes = 4 * 1024
    let kind: WaitingCommand
    private var state = State.start

    init(kind: WaitingCommand) { self.kind = kind }

    var isComplete: Bool {
        switch state {
        case .done, .failed: true
        case .start, .waiting, .refusing: false
        }
    }

    /// Returns the code when the line has it. Throws when the line can't come at this point.
    mutating func read(_ line: Data, page: (String) -> URL?) throws(VaultError) -> SignInCode? {
        guard line.count <= Self.maxLineBytes else { throw .invalidOutput }
        let isFirst: Bool
        switch state {
        case .done, .failed: throw .invalidOutput
        case .refusing(let text):
            state = .refusing(text + [0x0A] + line)
            return nil
        case .start: isFirst = true
        case .waiting: isFirst = false
        }
        if isFirst {
            // An older CLI prints an empty line before it refuses something.
            let text = String(decoding: line, as: UTF8.self).trimmingCharacters(in: .whitespaces)
            if text.isEmpty { return nil }
            if text == "{" {
                state = .refusing(line)
                return nil
            }
        }
        if RelicCLIClient.jsonError(line) != nil {
            state = .failed(line)
            return nil
        }
        guard let answer = try? JSONDecoder().decode(WaitingLine.self, from: line) else { throw .invalidOutput }
        switch answer.status {
        case kind.done:
            state = .done
            return nil
        case kind.waiting where isFirst:
            state = .waiting
            guard let userCode = kind.userCode(answer), userCode.wholeMatch(of: #/[A-Z0-9\-]{4,16}/#) != nil,
                  let page = kind.page(answer).flatMap(page),
                  let expiresAt = answer.expiresAt?.date, expiresAt > Date()
            else { throw .invalidOutput }
            return SignInCode(userCode: userCode, page: page, expiresAt: expiresAt)
        default:
            throw .invalidOutput
        }
    }

    func requireDone(_ result: CommandResult) throws(VaultError) {
        var result = result
        switch state {
        case .done where result.status == 0: return
        case .start, .waiting, .done: result.stdout = Data()
        case .failed(let document), .refusing(let document):
            guard result.status != 0, RelicCLIClient.jsonError(document) != nil else { throw .invalidOutput }
            result.stdout = document
        }
        throw RelicCLIClient.failure(of: result) { kind.endings[$0.code] }
    }
}

/// The app's own limit for the step that a sign-in is at. It ends the child.
private final class SignInLimit: @unchecked Sendable {
    private let command: any RunningCommand
    private let lock = NSLock()
    private var timer: Task<Void, Never>?
    private var step = 0
    private var error: VaultError?

    init(_ command: any RunningCommand) { self.command = command }

    var reached: VaultError? { lock.withLock { error } }

    /// Replaces the last limit.
    func set(_ seconds: TimeInterval, _ error: VaultError) {
        lock.withLock {
            step += 1
            let current = step
            timer?.cancel()
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(max(seconds, 0)))
                guard !Task.isCancelled else { return }
                self?.end(current, error)
            }
        }
    }

    func remove() {
        lock.withLock {
            step += 1
            timer?.cancel()
        }
    }

    private func end(_ current: Int, _ error: VaultError) {
        let isCurrent = lock.withLock {
            guard step == current else { return false }
            self.error = error
            return true
        }
        if isCurrent { command.cancel() }
    }
}
