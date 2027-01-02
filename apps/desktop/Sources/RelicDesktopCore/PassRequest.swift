import Foundation

/// One command of a job pass, with the keys of its policy entry that the pass gives.
public struct PassCommand: Codable, Equatable, Sendable {
    public let command: [String]
    public let environment: String
    public let keys: [String]
    public let lease: String?
    public let output: String?

    public init(command: [String], environment: String, keys: [String], lease: String? = nil, output: String? = nil) {
        self.command = command
        self.environment = environment
        self.keys = keys
        self.lease = lease
        self.output = output
    }
}

/// A job pass: one approval for several runs, until the time or the runs are over. The fields match
/// `desktopPassPayload` in apps/cli/mcp/desktop-approval.ts.
public struct PassPromptRequest: Codable, Equatable, Sendable {
    public static let maxCommands = 10
    public static let maxMinutes = 480
    public static let maxRuns = 200

    public let cwd: String
    public let projectId: String
    public let commands: [PassCommand]
    public let minutes: Int
    public let runs: Int
    public let endsOnSleep: Bool
    /// The agent gets the exit status only.
    public let reviewed: Bool
    public let timeoutMs: Double?

    public init(
        cwd: String,
        projectId: String,
        commands: [PassCommand],
        minutes: Int,
        runs: Int,
        endsOnSleep: Bool,
        reviewed: Bool,
        timeoutMs: Double?
    ) {
        self.cwd = cwd
        self.projectId = projectId
        self.commands = commands
        self.minutes = minutes
        self.runs = runs
        self.endsOnSleep = endsOnSleep
        self.reviewed = reviewed
        self.timeoutMs = timeoutMs
    }

    public func validated() throws -> PassPromptRequest {
        guard cwd.hasPrefix("/"), cwd.count <= 4_096 else { throw ApprovalProtocolError.invalidRequest("cwd") }
        guard !projectId.isEmpty, projectId.count <= 256 else {
            throw ApprovalProtocolError.invalidRequest("projectId")
        }
        guard (1...Self.maxCommands).contains(commands.count) else {
            throw ApprovalProtocolError.invalidRequest("commands")
        }
        guard (1...Self.maxMinutes).contains(minutes) else { throw ApprovalProtocolError.invalidRequest("minutes") }
        guard (1...Self.maxRuns).contains(runs) else { throw ApprovalProtocolError.invalidRequest("runs") }
        for entry in commands {
            try ApprovalPromptRequest.checkCommand(entry.command)
            try ApprovalPromptRequest.checkKeyNames(entry.keys, "keys")
            guard !entry.keys.isEmpty else { throw ApprovalProtocolError.invalidRequest("keys") }
            guard !entry.environment.isEmpty, entry.environment.count <= 256 else {
                throw ApprovalProtocolError.invalidRequest("environment")
            }
            if let lease = entry.lease, !ApprovalPromptRequest.isDuration(lease) {
                throw ApprovalProtocolError.invalidRequest("lease")
            }
            if let output = entry.output, output != ApprovalProtocol.redactedTail {
                throw ApprovalProtocolError.invalidRequest("output")
            }
        }
        if let timeoutMs {
            guard timeoutMs.isFinite, timeoutMs >= 1, timeoutMs <= 600_000 else {
                throw ApprovalProtocolError.invalidRequest("timeoutMs")
            }
        }
        return self
    }

    public var timeoutInterval: TimeInterval { (timeoutMs ?? 120_000) / 1_000 }
}

public struct PassWireRequest: Codable, Equatable, Sendable, ApprovalWire {
    public static let type = "pass"

    public let v: Int
    public let type: String
    public let id: String
    public let token: String
    public let pass: PassPromptRequest

    public init(v: Int, type: String, id: String, token: String, pass: PassPromptRequest) {
        self.v = v
        self.type = type
        self.id = id
        self.token = token
        self.pass = pass
    }

    public func validated(token expectedToken: String) throws -> PassPromptRequest {
        guard type == Self.type, v == ApprovalProtocol.passVersion, ApprovalWireRequest.isValidIdentifier(id) else {
            throw ApprovalProtocolError.invalidMessage
        }
        guard ApprovalCrypto.constantTimeEqual(token, expectedToken) else {
            throw ApprovalProtocolError.wrongToken
        }
        return try pass.validated()
    }
}

/// What the approval window asks about.
public enum ApprovalSubject: Equatable, Sendable {
    case run(ApprovalPromptRequest)
    case pass(PassPromptRequest)

    public var timeoutInterval: TimeInterval {
        switch self {
        case .run(let request): request.timeoutInterval
        case .pass(let pass): pass.timeoutInterval
        }
    }
}
