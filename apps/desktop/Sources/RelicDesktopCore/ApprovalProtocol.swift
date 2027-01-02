import CryptoKit
import Foundation

/// Wire values shared with apps/cli/mcp/desktop-approval.ts. Keep the version, paths and
/// MAC input in sync; the CLI authenticates every response with this MAC.
public enum ApprovalProtocol {
    public static let version = 1
    /// Requests with a lease or an output setting. An app that doesn't know it closes the connection, so
    /// nobody approves a setting they did not see. Version 2 is a consent.
    public static let settingsVersion = 3
    /// A job pass: one approval for several runs.
    public static let passVersion = 4
    public static let redactedTail = "redacted-tail"
    public static let directoryName = "desktop"
    public static let socketName = "approval.sock"
    public static let tokenName = "token"
    public static let maxMessageBytes = 64 * 1024
    public static let maxCommandArguments = 128
    public static let maxCommandArgumentLength = 4_096
    public static let maxCommandCharacters = 16_384
    public static let maxKeyNames = 512
    public static let maxKeyNameLength = 256
    public static let maxKeyNameCharacters = 16_384
}

public enum ApprovalDecision: String, Codable, Equatable, Sendable {
    case allowOnce = "allow-once"
    case allowSession = "allow-session"
    case deny
    case timeout
    case busy
    case invalid
}

public struct ApprovalPromptRequest: Codable, Equatable, Sendable {
    public let command: [String]
    public let cwd: String
    public let projectId: String?
    public let environment: String
    public let folder: String?
    public let scope: String?
    public let credentialSource: String
    public let allowDangerousEnvDump: Bool
    public let timeoutSeconds: Double
    public let keyNames: [String]?
    /// Set for a reviewed run only: the command gets these keys and no others.
    public let keys: [String]?
    /// How long a temporary database role can sign in, such as "15m".
    public let lease: String?
    /// "redacted-tail" when the agent sees the end of a failed command's output.
    public let output: String?
    public let allowSession: Bool
    public let sessionTtlMs: Double?
    public let timeoutMs: Double?

    public init(
        command: [String],
        cwd: String,
        projectId: String?,
        environment: String,
        folder: String?,
        scope: String?,
        credentialSource: String,
        allowDangerousEnvDump: Bool,
        timeoutSeconds: Double,
        keyNames: [String]?,
        keys: [String]? = nil,
        lease: String? = nil,
        output: String? = nil,
        allowSession: Bool,
        sessionTtlMs: Double?,
        timeoutMs: Double?
    ) {
        self.command = command
        self.cwd = cwd
        self.projectId = projectId
        self.environment = environment
        self.folder = folder
        self.scope = scope
        self.credentialSource = credentialSource
        self.allowDangerousEnvDump = allowDangerousEnvDump
        self.timeoutSeconds = timeoutSeconds
        self.keyNames = keyNames
        self.keys = keys
        self.lease = lease
        self.output = output
        self.allowSession = allowSession
        self.sessionTtlMs = sessionTtlMs
        self.timeoutMs = timeoutMs
    }

    static func checkCommand(_ command: [String]) throws {
        guard !command.isEmpty, command.count <= ApprovalProtocol.maxCommandArguments else {
            throw ApprovalProtocolError.invalidRequest("command")
        }
        var commandCharacters = 0
        for argument in command {
            guard argument.count <= ApprovalProtocol.maxCommandArgumentLength else {
                throw ApprovalProtocolError.invalidRequest("command argument")
            }
            commandCharacters += argument.count
        }
        guard commandCharacters <= ApprovalProtocol.maxCommandCharacters else {
            throw ApprovalProtocolError.invalidRequest("command")
        }
    }

    static func checkKeyNames(_ names: [String], _ field: String) throws {
        guard names.count <= ApprovalProtocol.maxKeyNames else {
            throw ApprovalProtocolError.invalidRequest(field)
        }
        var keyCharacters = 0
        for name in names {
            guard !name.isEmpty, name.count <= ApprovalProtocol.maxKeyNameLength else {
                throw ApprovalProtocolError.invalidRequest(field)
            }
            keyCharacters += name.count
        }
        guard keyCharacters <= ApprovalProtocol.maxKeyNameCharacters else {
            throw ApprovalProtocolError.invalidRequest(field)
        }
    }

    /// Rejects anything that would not fit on screen or is structurally impossible.
    public func validated() throws -> ApprovalPromptRequest {
        try Self.checkCommand(command)
        guard cwd.hasPrefix("/"), cwd.count <= 4_096 else {
            throw ApprovalProtocolError.invalidRequest("cwd")
        }
        guard !environment.isEmpty, environment.count <= 256 else {
            throw ApprovalProtocolError.invalidRequest("environment")
        }
        for (value, limit, name) in [
            (folder, 256, "folder"),
            (scope, 256, "scope"),
            (projectId, 256, "projectId"),
        ] {
            if let value, value.count > limit {
                throw ApprovalProtocolError.invalidRequest(name)
            }
        }
        guard ["session", "api-key", "service-token"].contains(credentialSource) else {
            throw ApprovalProtocolError.invalidRequest("credentialSource")
        }
        guard timeoutSeconds.isFinite, timeoutSeconds >= 1, timeoutSeconds <= 86_400 else {
            throw ApprovalProtocolError.invalidRequest("timeoutSeconds")
        }
        for (names, field) in [(keyNames, "keyNames"), (keys, "keys")] {
            if let names { try Self.checkKeyNames(names, field) }
        }
        if let lease, !Self.isDuration(lease) {
            throw ApprovalProtocolError.invalidRequest("lease")
        }
        if let output, output != ApprovalProtocol.redactedTail {
            throw ApprovalProtocolError.invalidRequest("output")
        }
        if let sessionTtlMs {
            guard sessionTtlMs.isFinite, sessionTtlMs >= 0, sessionTtlMs <= 900_000 else {
                throw ApprovalProtocolError.invalidRequest("sessionTtlMs")
            }
        }
        if let timeoutMs {
            guard timeoutMs.isFinite, timeoutMs >= 1, timeoutMs <= 600_000 else {
                throw ApprovalProtocolError.invalidRequest("timeoutMs")
            }
        }
        return self
    }

    /// A number and a unit, from 1s to 24h, as in `leaseDuration` in apps/cli/lib/db-lease.ts.
    static func isDuration(_ value: String) -> Bool {
        let units: [Character: Int] = ["s": 1, "m": 60, "h": 3_600, "d": 86_400]
        let digits = value.dropLast()
        guard let last = value.last, let unit = units[last], (1...6).contains(digits.count), digits.first != "0",
              digits.allSatisfy({ ("0"..."9").contains($0) }), let count = Int(digits)
        else { return false }
        return count * unit <= 86_400
    }

    public var timeoutInterval: TimeInterval {
        guard let timeoutMs, timeoutMs.isFinite, timeoutMs > 0 else {
            return 120
        }
        return timeoutMs / 1_000
    }

    public var sessionMinutes: Int {
        let ttl = sessionTtlMs ?? 0
        return max(1, Int((ttl / 60_000).rounded()))
    }
}

public enum ApprovalProtocolError: Error, Equatable, Sendable {
    case invalidRequest(String)
    case invalidMessage
    case wrongToken
}

/// A message that a person answers in the approval window.
protocol ApprovalWire: Decodable {
    var v: Int { get }
    var id: String { get }
}

public struct ApprovalWireRequest: Codable, Equatable, Sendable, ApprovalWire {
    public let v: Int
    public let type: String
    public let id: String
    public let token: String
    public let request: ApprovalPromptRequest

    public init(v: Int, type: String, id: String, token: String, request: ApprovalPromptRequest) {
        self.v = v
        self.type = type
        self.id = id
        self.token = token
        self.request = request
    }

    public func validated(token expectedToken: String) throws -> ApprovalPromptRequest {
        let hasSettings = request.lease != nil || request.output != nil
        guard type == "approval",
              v == (hasSettings ? ApprovalProtocol.settingsVersion : ApprovalProtocol.version)
        else {
            throw ApprovalProtocolError.invalidMessage
        }
        guard Self.isValidIdentifier(id) else {
            throw ApprovalProtocolError.invalidMessage
        }
        guard ApprovalCrypto.constantTimeEqual(token, expectedToken) else {
            throw ApprovalProtocolError.wrongToken
        }
        return try request.validated()
    }

    public static func isValidIdentifier(_ value: String) -> Bool {
        guard !value.isEmpty, value.count <= 64 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            (0x30...0x39).contains(scalar.value)
                || (0x41...0x5a).contains(scalar.value)
                || (0x61...0x7a).contains(scalar.value)
                || scalar.value == 0x2d
                || scalar.value == 0x5f
        }
    }
}

public struct ApprovalWireResponse: Encodable, Equatable, Sendable {
    public let v: Int
    public let type: String
    public let id: String
    public let decision: String
    public let mac: String

    /// `version` is the one of the request.
    public init(id: String, decision: ApprovalDecision, token: String, version: Int = ApprovalProtocol.version) {
        self.v = version
        self.type = "decision"
        self.id = id
        self.decision = decision.rawValue
        self.mac = ApprovalCrypto.mac(token: token, id: id, decision: decision.rawValue, version: version)
    }
}

public enum ApprovalCrypto {
    public static func randomToken() -> String {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<32).map { _ in UInt8.random(in: 0...255, using: &generator) }
        return hex(bytes)
    }

    public static func mac(
        token: String,
        id: String,
        decision: String,
        version: Int = ApprovalProtocol.version
    ) -> String {
        let key = SymmetricKey(data: Data(token.utf8))
        let message = Data("relic-desktop-approval-v\(version)\n\(id)\n\(decision)".utf8)
        let code = HMAC<SHA256>.authenticationCode(for: message, using: key)
        return hex(Array(code))
    }

    public static func constantTimeEqual(_ lhs: String, _ rhs: String) -> Bool {
        let a = Array(lhs.utf8)
        let b = Array(rhs.utf8)
        guard a.count == b.count else { return false }
        var difference: UInt8 = 0
        for index in a.indices {
            difference |= a[index] ^ b[index]
        }
        return difference == 0
    }

    static func hex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}

public enum ApprovalPaths {
    public static func defaultDirectory(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        home: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL {
        let configName = environment["DEV"] == "true" ? "relic-dev" : "relic"
        return home
            .appendingPathComponent(".config", isDirectory: true)
            .appendingPathComponent(configName, isDirectory: true)
            .appendingPathComponent(ApprovalProtocol.directoryName, isDirectory: true)
    }

    public static func socketPath(in directory: URL) -> String {
        directory.appendingPathComponent(ApprovalProtocol.socketName).path
    }

    public static func tokenPath(in directory: URL) -> String {
        directory.appendingPathComponent(ApprovalProtocol.tokenName).path
    }
}

/// Makes untrusted text unambiguous on screen: anything outside printable ASCII becomes an
/// escape, so control, bidi and zero-width characters cannot disguise a command.
public enum ApprovalDisplay {
    public static func quote(_ value: String) -> String {
        var out = "\""
        for scalar in value.unicodeScalars {
            switch scalar.value {
            case 0x22: out += "\\\""
            case 0x5c: out += "\\\\"
            case 0x0a: out += "\\n"
            case 0x09: out += "\\t"
            case 0x0d: out += "\\r"
            case 0x20...0x7e: out.unicodeScalars.append(scalar)
            default:
                let hex = String(scalar.value, radix: 16, uppercase: true)
                out += "\\u{" + String(repeating: "0", count: max(0, 4 - hex.count)) + hex + "}"
            }
        }
        return out + "\""
    }

    public static func hasEscapedCharacters(_ value: String) -> Bool {
        value.unicodeScalars.contains { !(0x20...0x7e).contains($0.value) }
    }

    public static func keyNamesText(_ names: [String]?) -> String {
        guard let names else { return "(not listed)" }
        if names.isEmpty { return "(none)" }
        return names.map(quote).joined(separator: ", ")
    }

    /// A reviewed run without a folder reads the root alone, where any other run reads every folder.
    public static func folderText(_ request: ApprovalPromptRequest) -> String {
        request.folder.map(quote) ?? (request.keys == nil ? "(all)" : "(root)")
    }

    public struct RunRow: Equatable, Sendable {
        public let label: String
        public let text: String
    }

    /// What the policy adds to a run and what the agent gets back, as the terminal says it
    /// (`formatApprovalRequest` in apps/cli/mcp/approval.ts). Empty for any other run.
    public static func runRows(_ request: ApprovalPromptRequest) -> [RunRow] {
        var rows: [RunRow] = []
        // The CLI sends the same list as the key names, which show above.
        if let keys = request.keys, keys != request.keyNames {
            rows.append(RunRow(label: "Only these keys", text: keyNamesText(keys)))
        }
        if let lease = request.lease { rows.append(leaseRow(lease)) }
        if request.output != nil {
            rows.append(tailRow)
        } else if request.keys != nil {
            rows.append(statusRow)
        }
        return rows
    }

    private static func leaseRow(_ lease: String) -> RunRow {
        RunRow(
            label: "Database lease",
            text: "\(lease). The PostgreSQL URL is replaced by a temporary role that is dropped when the command ends."
        )
    }

    private static let tailRow = RunRow(
        label: "MCP result",
        text: "If the command fails, the agent gets the last 40 lines of its output. Relic removes the secret values it knows, but can miss a changed one."
    )
    private static let statusRow = RunRow(label: "MCP result", text: "Exit status only. Command output is discarded.")

    /// What one command of a job pass gets, as the terminal says it (`formatPassRequest` in approval.ts).
    public static func passRows(_ command: PassCommand, reviewed: Bool) -> [RunRow] {
        var rows = [
            RunRow(label: "Environment", text: quote(command.environment)),
            RunRow(label: "Key names", text: keyNamesText(command.keys)),
        ]
        if let lease = command.lease { rows.append(leaseRow(lease)) }
        if command.output != nil {
            rows.append(tailRow)
        } else if reviewed {
            rows.append(statusRow)
        } else {
            rows.append(RunRow(
                label: "MCP result",
                text: "All output. Relic removes the secret values it knows, but can miss a changed one."
            ))
        }
        return rows
    }

    /// "1 h 30 min", as `formatPassMinutes` in approval.ts.
    public static func minutesText(_ minutes: Int) -> String {
        let parts = [minutes >= 60 ? "\(minutes / 60) h" : nil, minutes % 60 > 0 ? "\(minutes % 60) min" : nil]
        return parts.compactMap { $0 }.joined(separator: " ")
    }

    public static func hasEscapedCharacters(in pass: PassPromptRequest) -> Bool {
        ([pass.cwd, pass.projectId] + pass.commands.flatMap { $0.command + $0.keys + [$0.environment] })
            .contains(where: hasEscapedCharacters)
    }

    /// Whether anything in the request shows with an escape.
    public static func hasEscapedCharacters(in request: ApprovalPromptRequest) -> Bool {
        let single = [request.cwd, request.projectId, request.environment, request.folder, request.scope].compactMap { $0 }
        return (single + request.command + (request.keyNames ?? []) + (request.keys ?? [])).contains(where: hasEscapedCharacters)
    }

    public static func credentialLabel(_ source: String) -> String {
        switch source {
        case "session": "Relic login session and stored password"
        case "api-key": "RELIC_API_KEY and RELIC_PASSWORD"
        case "service-token": "RELIC_SERVICE_TOKEN"
        default: source
        }
    }

    public static func commandSummary(_ command: [String]) -> String {
        command.map { $0.count > 60 ? String($0.prefix(60)) + "…" : $0 }.joined(separator: " ")
    }
}
