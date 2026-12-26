import Foundation

/// What the person needs to approve a sign-in in the browser. The device code stays with the CLI.
public struct SignInCode: Equatable, Sendable {
    /// To compare with the one in the browser.
    public let userCode: String
    public let page: URL
    public let expiresAt: Date

    public init(userCode: String, page: URL, expiresAt: Date) {
        self.userCode = userCode
        self.page = page
        self.expiresAt = expiresAt
    }
}

extension RelicCLIClient {
    public func signIn() -> AsyncThrowingStream<SignInCode, any Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    try await signIn { continuation.yield($0) }
                    continuation.finish()
                } catch VaultError.unsupportedCLI {
                    sessionSupport.refuse(.signIn, trusted)
                    continuation.finish(throwing: VaultError.unsupportedCLI)
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private func signIn(_ show: (SignInCode) -> Void) async throws(VaultError) {
        guard !Task.isCancelled else { return }
        let request = try request(SessionArguments.signIn, timeout: limits.signInTimeout, outputLimit: limits.signInOutputLimit)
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
                try await follow(command, limit, show)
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

    private func follow(_ command: any RunningCommand, _ limit: SignInLimit, _ show: (SignInCode) -> Void) async throws {
        var answers = SignInAnswers()
        // The stored session is checked, then a code is asked for.
        limit.set(limits.timeout(requests: 2), .timedOut)
        for try await line in command.lines {
            if let code = try answers.read(line, page: signInPage) {
                limit.set(code.expiresAt.timeIntervalSinceNow + limits.signInGrace, .signInExpired)
                show(code)
            } else if answers.isComplete {
                limit.set(limits.overheadTimeout, .timedOut)
            }
        }
        let result = try await command.result()
        if let error = limit.reached { throw error }
        try answers.requireSignedIn(result)
    }
}

/// Reads what `login --json` prints: at most a code and then one last document, each on a line of its own.
private struct SignInAnswers {
    private enum State {
        case start
        case waiting
        case signedIn
        case failed(Data)
        /// An older CLI can print its refusal of the option over several lines.
        case refusing(Data)
    }

    private struct Line: Decodable {
        let status: String
        let userCode: String?
        let verificationUriComplete: String?
        let expiresAt: String?
    }

    private static let maxLineBytes = 4 * 1024
    private var state = State.start

    var isComplete: Bool {
        switch state {
        case .signedIn, .failed: true
        case .start, .waiting, .refusing: false
        }
    }

    /// Returns the code when the line has it. Throws when the line can't come at this point.
    mutating func read(_ line: Data, page: (String) -> URL?) throws(VaultError) -> SignInCode? {
        guard line.count <= Self.maxLineBytes else { throw .invalidOutput }
        let isFirst: Bool
        switch state {
        case .signedIn, .failed: throw .invalidOutput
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
        guard let answer = try? JSONDecoder().decode(Line.self, from: line) else { throw .invalidOutput }
        switch answer.status {
        case "logged_in":
            state = .signedIn
            return nil
        case "pending" where isFirst:
            state = .waiting
            guard let userCode = answer.userCode, userCode.wholeMatch(of: #/[A-Z0-9\-]{4,16}/#) != nil,
                  let page = answer.verificationUriComplete.flatMap(page),
                  let expiresAt = answer.expiresAt.flatMap({ try? CLIDocument.date($0) }), expiresAt > Date()
            else { throw .invalidOutput }
            return SignInCode(userCode: userCode, page: page, expiresAt: expiresAt)
        default:
            throw .invalidOutput
        }
    }

    func requireSignedIn(_ result: CommandResult) throws(VaultError) {
        var result = result
        switch state {
        case .signedIn where result.status == 0: return
        case .start, .waiting, .signedIn: result.stdout = Data()
        case .failed(let document), .refusing(let document):
            guard result.status != 0, RelicCLIClient.jsonError(document) != nil else { throw .invalidOutput }
            result.stdout = document
        }
        throw RelicCLIClient.failure(of: result) { error in
            switch error.code {
            case "login_denied": .signInDenied
            case "login_expired": .signInExpired
            default: nil
            }
        }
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
