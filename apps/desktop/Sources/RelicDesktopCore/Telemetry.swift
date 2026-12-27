import Foundation

/// The CLI's own telemetry setting, for what the person runs in a terminal. The app's commands are never
/// counted (see `SanitizedEnvironment`). Every method throws `VaultError`.
public protocol TelemetryClient: Sendable {
    /// The CLI's saved choice for its runs in a terminal. False while nothing is saved.
    func sendsTelemetry() async throws -> Bool
    func setTelemetry(_ isOn: Bool) async throws
}

enum TelemetryArguments {
    static let status = ["telemetry", "status", "--json"]

    static func set(_ isOn: Bool) -> [String] {
        ["telemetry", isOn ? "enable" : "disable", "--json"]
    }
}

extension RelicCLIClient: TelemetryClient {
    private struct Setting: Decodable {
        let enabled: Bool
    }

    public func sendsTelemetry() async throws -> Bool {
        let result = try await runTelemetry(TelemetryArguments.status)
        guard result.status == 0 else { throw Self.failure(of: result) }
        guard let setting = Self.setting(in: result) else { throw VaultError.invalidOutput }
        return setting
    }

    public func setTelemetry(_ isOn: Bool) async throws {
        let result = try await started { try await runTelemetry(TelemetryArguments.set(isOn)) }
        try requireChange(result)
        guard Self.setting(in: result) == isOn else { throw VaultError.outcomeUnknown }
    }

    /// The setting is a file on this Mac, so no request is sent.
    private func runTelemetry(_ arguments: [String]) async throws -> CommandResult {
        try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 0),
                          outputLimit: limits.changeOutputLimit)
    }

    private static func setting(in result: CommandResult) -> Bool? {
        try? JSONDecoder().decode(Setting.self, from: result.stdout).enabled
    }
}
