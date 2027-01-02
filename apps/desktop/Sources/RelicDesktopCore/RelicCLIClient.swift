import Foundation

public protocol VaultClient: Sendable {
    func listItems() async throws -> VaultList
    /// Field names and links of one item, never its values.
    func showItem(_ id: String) async throws -> VaultItemDetail
    /// Returns the new item's ID.
    func add(_ credential: NewCredential) async throws -> String
    /// Throws `.itemChanged` when the item has another revision by now. Throws `.unsupportedCLI` on a CLI
    /// that can only replace a whole item: the app doesn't know the other fields.
    func update(_ change: VaultItemChange, of id: String, ifRevision revision: Int) async throws
    /// Takes the item's links with it.
    func delete(_ id: String) async throws
    /// Nil removes the date. It is sent to the second.
    func setExpiry(_ date: Date?, of id: String) async throws
    /// Hands a field to the person's own development runs from then on. Authenticate the person first.
    /// Throws `.linkWouldReplace` when the variable exists and the link doesn't say to replace it.
    /// `reviewed` is what `reviewLink` returned.
    func link(_ link: NewVaultLink, of id: String, reviewed: ConsentAction.VaultLink?) async throws
    /// What linking changes, for the person to confirm. Changes nothing, and refuses what `link` refuses. Nil
    /// when this CLI links without a consent.
    func reviewLink(_ link: NewVaultLink, of id: String) async throws -> ConsentAction.VaultLink?
    func unlink(_ link: VaultLink, of id: String) async throws
    /// Returns the plaintext of one field. Authenticate the person first. `revision` is the one of the
    /// detail that they look at. Throws `.reviewChanged` when the item has another one by now.
    func value(ofField field: String, item id: String, revision: Int) async throws -> SecretValue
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
        /// For all the commands that look for projects that wait for access, together. The sidebar waits for
        /// their answer and can do without it, so a slow one must not hold up the projects.
        public var waitingProjectsTimeout: TimeInterval = 10
        public var projectsOutputLimit = ProjectTreeDecoder.defaultMaxBytes
        public var secretsOutputLimit = SecretListDecoder.defaultMaxBytes
        public var rotationOutputLimit = RotationReportDecoder.defaultMaxBytes
        public var valueOutputLimit = RevealedSecretDecoder.defaultMaxBytes
        public var historyOutputLimit = SecretHistoryDecoder.defaultMaxBytes
        /// For the CLIs that print all versions when one is asked for.
        public var historyValuesOutputLimit = SecretHistoryDecoder.maxBytesWithValues
        public var changeOutputLimit = 64 * 1024
        /// People, requests and service accounts.
        public var peopleOutputLimit = 1024 * 1024
        /// A plan and its result name every entry of the file.
        public var importOutputLimit = 4 * 1024 * 1024
        /// For an error document. A success prints nothing.
        public var exportOutputLimit = 64 * 1024
        public var timelineOutputLimit = TimelineDecoder.defaultMaxBytes
        /// A new project key encrypts every secret and its history again. Not to be stopped early.
        public var keyRotationTimeout: TimeInterval = 600
        /// Longer than any sign-in code lives. The server gives one 30 minutes.
        public var signInTimeout: TimeInterval = 45 * 60
        /// How long after its code expired a sign-in may still answer.
        public var signInGrace: TimeInterval = 15
        public var signInOutputLimit = 16 * 1024
        public init() {}

        /// Long enough for every request of a command to use its full time, so a command that is
        /// still working isn't stopped.
        func timeout(requests: Int) -> TimeInterval {
            overheadTimeout + Double(requests) * requestTimeout
        }
    }

    public static let listArguments = ["vault", "list", "--json"]
    public static let addArguments = ["vault", "add", "--stdin", "--json"]

    let trusted: ValidatedExecutable
    private let verify: @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable
    private let runner: any CommandRunning
    let streamer: any CommandStreaming
    /// The page to open for an address that `login` printed. Nil when it isn't Relic's.
    let signInPage: @Sendable (String) -> URL?
    private let environment: @Sendable (ValidatedExecutable) -> [String: String]
    let limits: Limits
    let support: CLIOptionSupport
    let sessionSupport: SessionSupport
    let tickets: ConsentTickets?

    /// `tickets` are the ones that the approval socket's server answers from. Without them nothing that
    /// needs the person's consent can run.
    public init(
        trusted: ValidatedExecutable,
        verify: @escaping @Sendable (ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable = { trusted throws(ExecutableTrustError) in
            try ExecutableValidator().verify(trusted)
        },
        runner: any CommandRunning = ProcessCommandRunner(),
        streamer: any CommandStreaming = ProcessCommandRunner(),
        signInPage: (@Sendable (String) -> URL?)? = nil,
        environment: @escaping @Sendable (ValidatedExecutable) -> [String: String] = SanitizedEnvironment.current(for:),
        limits: Limits = Limits(),
        support: CLIOptionSupport = .shared,
        sessionSupport: SessionSupport = .shared,
        tickets: ConsentTickets? = nil
    ) {
        self.trusted = trusted
        self.verify = verify
        self.runner = runner
        self.streamer = streamer
        self.signInPage = signInPage ?? { DashboardLink.trusted($0) }
        self.environment = environment
        self.limits = limits
        self.support = support
        self.sessionSupport = sessionSupport
        self.tickets = tickets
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
        await learnSessionSupport()
        guard sessionSupport.answersWhoami(trusted) == false else { return error }
        return .cliLocked(detail: "The Relic CLI couldn't open your vault. Run `relic` in Terminal and enter your master password, then reload.")
    }

    /// Finds out once per file whether the CLI answers `whoami --json`, which tells what it can do about
    /// its session. Without a session the command asks the server for nothing.
    func learnSessionSupport() async {
        guard sessionSupport.answersWhoami(trusted) == nil else { return }
        _ = try? await askWhoami()
    }

    func askWhoami() async throws -> CommandResult {
        let result = try await run(arguments: ProjectArguments.account, input: nil, timeout: limits.timeout(requests: 1),
                                   outputLimit: AccountDecoder.maxBytes)
        if Self.rejectsOption("--json", result) {
            sessionSupport.record(answersWhoami: false, trusted)
        } else if result.status == 0 || Self.jsonError(result.stdout) != nil {
            sessionSupport.record(answersWhoami: true, trusted)
        }
        return result
    }

    public func showItem(_ id: String) async throws -> VaultItemDetail {
        let result = try await execute(arguments: VaultArguments.show(id), input: nil, timeout: limits.showTimeout,
                                       outputLimit: limits.showOutputLimit)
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

    /// After an error about the session the window offers what the CLI can do about it, so that has to be
    /// known before the error is thrown.
    /// `lateInput` makes the input from the process ID, and stands in for `input`.
    func execute(arguments: [String], input: Data?, timeout: TimeInterval, outputLimit: Int,
                 lateInput: (@Sendable (Int32) -> Data?)? = nil) async throws -> CommandResult {
        let result = try await run(arguments: arguments, input: input, timeout: timeout, outputLimit: outputLimit,
                                   lateInput: lateInput)
        if result.status != 0, sessionSupport.answersWhoami(trusted) == nil {
            switch Self.classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout) {
            case .signedOut, .cliLocked, .passwordIncorrect, .noKeys: await learnSessionSupport()
            default: break
            }
        }
        return result
    }

    private func run(arguments: [String], input: Data?, timeout: TimeInterval, outputLimit: Int,
                     lateInput: (@Sendable (Int32) -> Data?)? = nil) async throws -> CommandResult {
        let request = try request(arguments, input: input, timeout: timeout, outputLimit: outputLimit)
        do {
            if let lateInput { return try await runner.run(request, lateInput: lateInput) }
            return try await runner.run(request)
        } catch let error as CommandRunnerError {
            switch error {
            case .launchFailed: throw VaultError.launchFailed
            case .timedOut: throw VaultError.timedOut
            case .outputLimitExceeded: throw VaultError.outputTooLarge
            }
        }
    }

    /// Looks at the executable again, so call it right before the start.
    func request(_ arguments: [String], input: Data? = nil, timeout: TimeInterval,
                 outputLimit: Int) throws(VaultError) -> CommandRequest {
        let executable: ValidatedExecutable
        do {
            executable = try verify(trusted)
        } catch {
            throw .untrustedExecutable(error)
        }
        return CommandRequest(
            executableURL: URL(fileURLWithPath: executable.resolvedPath),
            arguments: arguments,
            environment: environment(executable),
            standardInput: input,
            timeout: timeout,
            stdoutLimit: outputLimit,
            stderrLimit: limits.stderrLimit
        )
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
        // The CLI's sentences for these speak to a person at a terminal, so they are never shown.
        case "ticket_rejected", "approval_failed", "approval_busy", "approval_required", "desktop_unavailable",
             "desktop_unsupported":
            return .confirmationFailed
        case "review_changed": return .reviewChanged
        case "item_changed": return .itemChanged
        case "recovery_code_invalid": return .recoveryCodeInvalid
        case "recovery_code_wrong": return .recoveryCodeWrong
        case "no_recovery_code": return .noRecoveryCode
        case "device_request_denied": return .deviceRequestDenied
        case "device_request_expired": return .deviceRequestExpired
        case "device_code_mismatch": return .deviceCodeMismatch
        // Decided, withdrawn or expired by now: the list that showed it as open is old.
        case "request_closed": return .notFound(.request, detail: detail)
        case "secret_exists":
            return .replacementNotConfirmed(detail ?? "This secret already exists. Its old value stays in the history.")
        case "invalid_option":
            if let price = paymentToConfirm(envelope, redacting: secrets)
                ?? price(in: envelope?.message, redacting: secrets) {
                return .paymentConfirmationNeeded(price: price)
            }
            // Only at the start: these messages are about the arguments, and can repeat them.
            if usageErrors.contains(where: text.hasPrefix) || text.prefixMatch(of: #/\d+ unexpected argument/#) != nil {
                return .unsupportedCLI
            }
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
        if mentions(["encrypteddata must be a non-empty string"]) {
            return .protectedEnvironment(detail: "This Relic CLI can't read values of a protected environment. Update it and trust it again.")
        }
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
            mentions(["\($0.rawValue) not found", "\($0.rawValue) \"\" not found",
                      "\($0.rawValue) with id \"\" not found"])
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
