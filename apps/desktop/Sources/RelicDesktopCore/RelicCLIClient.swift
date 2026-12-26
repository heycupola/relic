import Foundation

public protocol VaultClient: Sendable {
    func listItems() async throws -> [VaultItem]
    /// Field names and links of one item, never its values.
    func showItem(_ id: String) async throws -> VaultItemDetail
    func add(_ credential: NewCredential) async throws
}

public protocol UserAuthenticating: Sendable {
    func authenticate(reason: String) async throws
}

/// Talks to the trusted `relic` executable using fixed argument arrays and stdin only.
public struct RelicCLIClient: VaultClient {
    public struct Limits: Sendable {
        public var listTimeout: TimeInterval = 20
        public var showTimeout: TimeInterval = 20
        public var addTimeout: TimeInterval = 45
        public var listOutputLimit = VaultListDecoder.defaultMaxBytes
        public var showOutputLimit = VaultDetailDecoder.defaultMaxBytes
        public var addOutputLimit = 64 * 1024
        public var stderrLimit = 64 * 1024
        public init() {}
    }

    public static let listArguments = ["vault", "list", "--json"]
    /// The item's reference goes between these two.
    public static let showArgumentsPrefix = ["vault", "show"]
    public static let showArgumentsSuffix = ["--json"]
    public static let addArguments = ["vault", "add", "--stdin"]

    private let trusted: ValidatedExecutable
    private let verify: @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable
    private let runner: any CommandRunning
    private let environment: @Sendable (ValidatedExecutable) -> [String: String]
    private let limits: Limits

    public init(
        trusted: ValidatedExecutable,
        verify: @escaping @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable = { trusted throws(ExecutableTrustError) in
            try ExecutableValidator().verify(trusted)
        },
        runner: any CommandRunning = ProcessCommandRunner(),
        environment: @escaping @Sendable (ValidatedExecutable) -> [String: String] = SanitizedEnvironment.current(for:),
        limits: Limits = Limits()
    ) {
        self.trusted = trusted
        self.verify = verify
        self.runner = runner
        self.environment = environment
        self.limits = limits
    }

    public func listItems() async throws -> [VaultItem] {
        let expiryOption = "--with-expiry"
        var result = try await execute(
            arguments: Self.listArguments + [expiryOption], input: nil,
            timeout: limits.listTimeout, outputLimit: limits.listOutputLimit
        )
        // Legacy CLIs reject the option before fetching any records. Never retry an
        // authentication, malformed response or transport error as a legacy request.
        if result.status != 0 {
            let diagnostic = String(decoding: result.stderr, as: UTF8.self).lowercased()
            if diagnostic.contains("unknown option") && diagnostic.contains(expiryOption) {
                result = try await execute(
                    arguments: Self.listArguments, input: nil,
                    timeout: limits.listTimeout, outputLimit: limits.listOutputLimit
                )
            }
        }
        guard result.status == 0 else {
            throw Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout)
        }
        do {
            return try VaultListDecoder.decode(result.stdout, maxBytes: limits.listOutputLimit)
        } catch {
            throw VaultError.invalidOutput
        }
    }

    public func showItem(_ id: String) async throws -> VaultItemDetail {
        // The CLI would read an ID that starts with "-" as an option.
        guard VaultListDecoder.isReference(id), !id.hasPrefix("-") else {
            throw VaultError.invalidInput("That isn't a valid item reference.")
        }
        let result = try await execute(
            arguments: Self.showArgumentsPrefix + [id] + Self.showArgumentsSuffix, input: nil,
            timeout: limits.showTimeout, outputLimit: limits.showOutputLimit
        )
        guard result.status == 0 else {
            throw Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout)
        }
        do {
            return try VaultDetailDecoder.decode(result.stdout, expecting: id, maxBytes: limits.showOutputLimit)
        } catch {
            throw VaultError.invalidOutput
        }
    }

    public func add(_ credential: NewCredential) async throws {
        let validated = try credential.validated()
        var payload = try validated.stdinPayload()
        defer { payload.resetBytes(in: 0..<payload.count) }
        let result = try await execute(
            arguments: Self.addArguments, input: payload,
            timeout: limits.addTimeout, outputLimit: limits.addOutputLimit
        )
        guard result.status == 0 else {
            throw Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout,
                                       redacting: validated.secretValues)
        }
    }

    private func execute(arguments: [String], input: Data?, timeout: TimeInterval, outputLimit: Int) async throws -> CommandResult {
        let executable: ValidatedExecutable
        do {
            executable = try verify(trusted)
        } catch {
            throw VaultError.untrustedExecutable(error)
        }
        let request = CommandRequest(
            executableURL: URL(fileURLWithPath: executable.resolvedPath),
            arguments: arguments,
            environment: environment(executable),
            standardInput: input,
            timeout: timeout,
            stdoutLimit: outputLimit,
            stderrLimit: limits.stderrLimit
        )
        do {
            return try await runner.run(request)
        } catch let error as CommandRunnerError {
            switch error {
            case .launchFailed: throw VaultError.launchFailed
            case .timedOut: throw VaultError.timedOut
            case .outputLimitExceeded: throw VaultError.outputTooLarge
            }
        }
    }

    /// With `--json` the CLI reports failures on stdout as `{"error":{"code","message"}}`;
    /// otherwise as text on stderr. Both are sanitized before anything is shown.
    public static func classifyFailure(status: Int32, stderr: Data, stdout: Data = Data(),
                                       redacting secrets: [String] = []) -> VaultError {
        let envelope = jsonError(stdout)
        var diagnostics = Data(envelope?.message.utf8 ?? "".utf8)
        if !stderr.isEmpty {
            if !diagnostics.isEmpty { diagnostics.append(Data("\n".utf8)) }
            diagnostics.append(stderr)
        }
        let detail = OutputSanitizer.summary(diagnostics, redacting: secrets)
        let text = OutputSanitizer.clean(diagnostics, redacting: secrets).lowercased()
        let words = Set(text.split(whereSeparator: { !$0.isLetter }).map(String.init))

        if envelope?.code == "not_logged_in" { return .signedOut(detail: detail) }

        let unsupported = ["unknown command", "unknown option", "unknown argument", "unrecognized command", "too many arguments"]
        if unsupported.contains(where: text.contains) { return .unsupportedCLI }

        let signedOut = ["not logged in", "not signed in", "relic login", "please log in", "login required",
                         "session expired", "unauthenticated", "unauthorized", "not authenticated"]
        if signedOut.contains(where: text.contains) { return .signedOut(detail: detail) }

        if words.contains("locked") || words.contains("unlock") || text.contains("password required")
            || text.contains("no password set") || text.contains("passphrase") {
            return .cliLocked(detail: detail)
        }
        return .commandFailed(status: status, detail: detail)
    }

    private struct ErrorEnvelope: Decodable {
        struct Body: Decodable {
            let code: String
            let message: String
        }
        let error: Body
    }

    static func jsonError(_ stdout: Data) -> (code: String, message: String)? {
        guard !stdout.isEmpty, stdout.count <= 64 * 1024,
              let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: stdout),
              envelope.error.code.count <= 64
        else { return nil }
        return (envelope.error.code, envelope.error.message)
    }
}
