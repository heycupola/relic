import Foundation

public protocol VaultClient: Sendable {
    func listItems() async throws -> VaultList
    /// Field names and links of one item, never its values.
    func showItem(_ id: String) async throws -> VaultItemDetail
    /// Returns the new item's ID.
    func add(_ credential: NewCredential) async throws -> String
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
        public var stderrLimit = 64 * 1024
        /// The project commands send several backend requests, and the CLI gives each one 30 s.
        public var requestTimeout: TimeInterval = 30
        /// Start, session refresh and key derivation, on top of the requests.
        public var overheadTimeout: TimeInterval = 15
        /// All projects load in three rounds of parallel requests, and each environment downloads its data.
        public var projectsTimeout: TimeInterval = 180
        public var projectsOutputLimit = ProjectTreeDecoder.defaultMaxBytes
        public var secretsOutputLimit = SecretListDecoder.defaultMaxBytes
        public var rotationOutputLimit = RotationReportDecoder.defaultMaxBytes
        public var valueOutputLimit = RevealedSecretDecoder.defaultMaxBytes
        public var historyOutputLimit = SecretHistoryDecoder.defaultMaxBytes
        /// For the CLIs that print all versions when one is asked for.
        public var historyValuesOutputLimit = SecretHistoryDecoder.maxBytesWithValues
        public var changeOutputLimit = 64 * 1024
        public init() {}

        /// Long enough for every request of a command to use its full time, so a command that is
        /// still working isn't stopped.
        func timeout(requests: Int) -> TimeInterval {
            overheadTimeout + Double(requests) * requestTimeout
        }
    }

    public static let listArguments = ["vault", "list", "--json"]
    /// The item's reference goes between these two.
    public static let showArgumentsPrefix = ["vault", "show"]
    public static let showArgumentsSuffix = ["--json"]
    public static let addArguments = ["vault", "add", "--stdin", "--json"]

    let trusted: ValidatedExecutable
    private let verify: @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable
    private let runner: any CommandRunning
    private let environment: @Sendable (ValidatedExecutable) -> [String: String]
    let limits: Limits
    let support: CLIOptionSupport

    public init(
        trusted: ValidatedExecutable,
        verify: @escaping @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable = { trusted throws(ExecutableTrustError) in
            try ExecutableValidator().verify(trusted)
        },
        runner: any CommandRunning = ProcessCommandRunner(),
        environment: @escaping @Sendable (ValidatedExecutable) -> [String: String] = SanitizedEnvironment.current(for:),
        limits: Limits = Limits(),
        support: CLIOptionSupport = .shared
    ) {
        self.trusted = trusted
        self.verify = verify
        self.runner = runner
        self.environment = environment
        self.limits = limits
        self.support = support
    }

    public func listItems() async throws -> VaultList {
        let expiryOption = "--with-expiry"
        var result = try await execute(
            arguments: Self.listArguments + [expiryOption], input: nil,
            timeout: limits.listTimeout, outputLimit: limits.listOutputLimit
        )
        // Legacy CLIs reject the option before fetching any records. Never retry an
        // authentication, malformed response or transport error as a legacy request.
        if Self.rejectsOption(expiryOption, result) {
            result = try await execute(
                arguments: Self.listArguments, input: nil,
                timeout: limits.listTimeout, outputLimit: limits.listOutputLimit
            )
        }
        guard result.status == 0 else { throw await listFailure(result) }
        do {
            return try VaultListDecoder.decode(result.stdout, maxBytes: limits.listOutputLimit)
        } catch {
            throw VaultError.invalidOutput
        }
    }

    /// CLI 0.16.1 has one text for everything that can go wrong in the vault. When the list fails with
    /// it, there is no item that could be missing and no plan that could refuse, and the usual cause is
    /// that no master password is stored. Newer CLIs name that case themselves and print the text for
    /// other failures, so it means this only on a CLI without `whoami --json`. That one refuses the
    /// option before it asks the backend for anything.
    private func listFailure(_ result: CommandResult) async -> VaultError {
        let error = Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout)
        guard case .commandFailed(_, let detail?) = error, detail.hasPrefix("Vault operation failed.") else { return error }
        do {
            _ = try await account()
        } catch VaultError.unsupportedCLI {
            return .cliLocked(detail: "The Relic CLI couldn't open your vault. Run `relic` in Terminal and enter your master password, then reload.")
        } catch {}
        return error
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

    public func add(_ credential: NewCredential) async throws -> String {
        let validated = try credential.validated()
        var payload = try validated.stdinPayload()
        defer { payload.resetBytes(in: 0..<payload.count) }
        let report = try await report(redacting: validated.secretValues) {
            try await execute(arguments: Self.addArguments, input: payload, timeout: limits.addTimeout,
                              outputLimit: limits.changeOutputLimit)
        }
        return try report.newID()
    }

    /// Runs a command with options that older CLIs refuse before they read stdin or ask the backend
    /// for anything, and again without the one that was refused. The CLI names one at a time, so the
    /// command runs at most once more per option. Any other failure is never tried again. The refusals
    /// are remembered.
    func execute(preferring options: [String], input: Data? = nil, timeout: TimeInterval, outputLimit: Int,
                 arguments: (_ options: Set<String>) throws(VaultError) -> [String]) async throws -> CommandResult {
        var remaining = Set(options.filter { support.mayAccept($0, trusted) })
        while true {
            let result = try await execute(arguments: try arguments(remaining), input: input, timeout: timeout,
                                           outputLimit: outputLimit)
            guard let refused = remaining.first(where: { Self.rejectsOption($0, result) }) else { return result }
            support.reject(refused, trusted)
            remaining.remove(refused)
        }
    }

    static func rejectsOption(_ option: String, _ result: CommandResult) -> Bool {
        guard result.status != 0 else { return false }
        let diagnostic: String
        if let error = jsonError(result.stdout) {
            guard error.code == "invalid_option" else { return false }
            diagnostic = error.message
        } else {
            // A CLI that refuses an option prints nothing on stdout. Other output can hold a value, and
            // a command that printed one is never run again.
            guard result.stdout.allSatisfy({ [0x20, 0x09, 0x0A, 0x0D].contains($0) }) else { return false }
            diagnostic = OutputSanitizer.clean(result.stderr)
        }
        // Only at the start of a line, because the CLI doesn't quote every name that people chose. And only
        // the first option, because the CLI can suggest another one behind it.
        return diagnostic.lowercased()
            .matches(of: #/(?m)^[ \t]*(?:error:[ \t]+)?unknown option[ \t]+['`]?(?<name>--[a-z0-9-]+)/#)
            .contains { $0.name == option }
    }

    func execute(arguments: [String], input: Data?, timeout: TimeInterval, outputLimit: Int) async throws -> CommandResult {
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

    /// With `--json` the CLI reports failures on stdout as `{"error":{"code","message", …}}`;
    /// otherwise as text on stderr. The text is sanitized before anything is shown.
    public static func classifyFailure(status: Int32, stderr: Data, stdout: Data = Data(),
                                       redacting secrets: [String] = []) -> VaultError {
        let envelope = jsonError(stdout)
        // With an envelope, stderr repeats its message or has notes that aren't about the failure.
        let hasMessage = envelope?.message.contains { !$0.isWhitespace } == true
        let diagnostics = hasMessage ? Data((envelope?.message ?? "").utf8) : stderr
        let detail = OutputSanitizer.summary(diagnostics, redacting: secrets)

        // The CLI quotes names that people chose. A project called "Locked" must not decide anything.
        let text = OutputSanitizer.clean(diagnostics, redacting: secrets).lowercased()
            .replacing(#/"[^"\n]*"/#, with: "\"\"")
        func mentions(_ phrases: [String]) -> Bool { phrases.contains(where: text.contains) }

        switch envelope?.code {
        case "not_logged_in": return .signedOut(detail: detail)
        case "password_required": return .cliLocked(detail: detail)
        case "password_incorrect": return .passwordIncorrect(detail: detail)
        case "no_keys": return .noKeys(detail: detail)
        case "network": return .network(detail: detail)
        case "rate_limited":
            return .rateLimited(retryAfterSeconds: waitingTime(envelope?.retryAfterSeconds))
        case "plan_required":
            return .planRequired(detail: detail, upgradeURL: envelope?.upgradeUrl.flatMap { DashboardLink.trusted($0) })
        case "permission_denied", "project_inaccessible": return .readOnly(detail: detail)
        case "grant_required": return .protectedEnvironment(detail: detail)
        case "secret_exists":
            return .replacementNotConfirmed(detail ?? "This secret already exists. Its old value stays in the history.")
        case "invalid_option":
            if let price = paymentToConfirm(envelope, redacting: secrets)
                ?? price(in: envelope?.message, redacting: secrets) {
                return .paymentConfirmationNeeded(price: price)
            }
            // Only at the start: these messages are about the arguments, and can repeat them.
            if usageErrors.contains(where: text.hasPrefix) { return .unsupportedCLI }
        case let code?:
            if let object = MissingObject.allCases.first(where: { code == "\($0.rawValue)_not_found" }) {
                return .notFound(object, detail: detail)
            }
        case nil:
            if mentions(usageErrors + ["unknown argument", "unrecognized command", "too many arguments"]) {
                return .unsupportedCLI
            }
        }

        // `secrets get` receives no ciphertext in a protected environment and says only this.
        if mentions(["encrypteddata must be a non-empty string"]) { return .protectedEnvironment(detail: nil) }
        if mentions(["is protected. request time-limited access", "this environment is protected",
                     "delete a protected environment", "this grant ", "access grant was not found"]) {
            return .protectedEnvironment(detail: detail)
        }
        if mentions(["so it is read-only", "is read-only", "are read-only", "as read-only", "have read-only access",
                     "project is archived", "project \"\" is archived",
                     "only the project owner or an organization admin can change it"]) {
            return .readOnly(detail: detail)
        }
        if let object = MissingObject.allCases.first(where: {
            mentions(["\($0.rawValue) not found", "\($0.rawValue) \"\" not found"])
        }) {
            return .notFound(object, detail: detail)
        }
        if text.contains(#/version \d+ not found/#) { return .notFound(.version, detail: detail) }

        // Errors about the session close the lists, so an error about the arguments is never one.
        if envelope?.code != "invalid_option" {
            if mentions(["no encryption keys found"]) { return .noKeys(detail: detail) }
            if mentions(["stored password may be incorrect"]) { return .passwordIncorrect(detail: detail) }
            if mentions(["couldn't reach relic"]) { return .network(detail: detail) }
            if mentions(["not logged in", "not signed in", "relic login", "please log in", "login required",
                         "session expired", "unauthenticated", "unauthorized", "not authenticated"]) {
                return .signedOut(detail: detail)
            }
            // Whole phrases: the CLI doesn't quote every name, and a secret can be called UNLOCK_CODE.
            if mentions(["is locked", "vault locked", "password required", "no password set", "no password available"]) {
                return .cliLocked(detail: detail)
            }
        }
        return .commandFailed(status: status, detail: detail)
    }

    private static let usageErrors = ["unknown command", "unknown option", "unexpected argument"]

    /// Whole seconds. 0 stands for a time that isn't known: a missing number, or one that no server means.
    private static func waitingTime(_ seconds: Double?) -> Int {
        guard let seconds, (0...86_400).contains(seconds) else { return 0 }
        return Int(seconds.rounded(.up))
    }

    /// What a newer CLI wants to have confirmed. CLI 0.16.1 has only the message that `price` reads.
    private static func paymentToConfirm(_ error: ErrorBody?, redacting secrets: [String]) -> String? {
        guard error?.confirmation == "payment", let message = error?.confirmationMessage else { return nil }
        return OutputSanitizer.summary(Data(message.utf8), redacting: secrets)
    }

    /// The price sentence of a payment confirmation, without the part that is for a terminal.
    private static func price(in message: String?, redacting secrets: [String]) -> String? {
        let suffix = "Re-run with --yes to confirm."
        guard let message = message?.trimmingCharacters(in: .whitespacesAndNewlines), message.hasSuffix(suffix)
        else { return nil }
        return OutputSanitizer.summary(Data(message.dropLast(suffix.count).utf8), redacting: secrets)
    }

    private struct ErrorEnvelope: Decodable {
        let error: ErrorBody
    }

    struct ErrorBody: Decodable {
        let code: String
        let message: String
        let confirmation: String?
        let confirmationMessage: String?
        let upgradeUrl: String?
        let retryAfterSeconds: Double?

        private enum CodingKeys: String, CodingKey {
            case code, message, confirmation, confirmationMessage, upgradeUrl, retryAfterSeconds
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            code = try container.decode(String.self, forKey: .code)
            let text = try container.decode(String.self, forKey: .message)
            // `secrets --json` puts the terminal's prefix into the message.
            message = text.hasPrefix("Error: ") ? String(text.dropFirst(7)) : text
            // An odd extra doesn't cost the code and the message.
            confirmation = try? container.decode(String.self, forKey: .confirmation)
            confirmationMessage = try? container.decode(String.self, forKey: .confirmationMessage)
            upgradeUrl = try? container.decode(String.self, forKey: .upgradeUrl)
            retryAfterSeconds = try? container.decode(Double.self, forKey: .retryAfterSeconds)
        }
    }

    static func jsonError(_ stdout: Data) -> ErrorBody? {
        guard !stdout.isEmpty, stdout.count <= 64 * 1024,
              let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: stdout),
              envelope.error.code.count <= 64
        else { return nil }
        return envelope.error
    }
}
