import Darwin
import Foundation

/// The ways into an account beside its master password, as `relic recovery status --json` reports them.
public struct RecoveryStatus: Equatable, Sendable {
    /// False until the account has a master password.
    public let hasKeys: Bool
    /// When the recovery code was made. Nil when there is none.
    public let codeCreatedAt: Date?
    /// How many passkeys open the account on Relic's website.
    public let passkeys: Int
    /// Whether the CLI can open the account's keys on this Mac.
    public let canUnlock: Bool

    public init(hasKeys: Bool = true, codeCreatedAt: Date?, passkeys: Int = 0, canUnlock: Bool = true) {
        self.hasKeys = hasKeys
        self.codeCreatedAt = codeCreatedAt
        self.passkeys = passkeys
        self.canUnlock = canUnlock
    }
}

/// A device that waits for the account's key. Its code isn't in the list: the person has it.
public struct WaitingDevice: Equatable, Identifiable, Sendable {
    public let id: String
    /// What the device calls itself, safe to show.
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// The recovery code and other devices. Every method throws `VaultError`, and `.unsupportedCLI` on a CLI
/// without these commands. A review changes nothing. Authenticate the person before the method that takes it.
public protocol RecoveryClient: Sendable {
    func recoveryStatus() async throws -> RecoveryStatus
    func reviewNewRecoveryCode() async throws -> ConsentAction.RecoveryCreate
    /// The new code works from then on, and is never returned again.
    func createRecoveryCode(_ reviewed: ConsentAction.RecoveryCreate) async throws -> SecretValue
    /// Tries a code and doesn't use it up. Throws when it doesn't open the account.
    func checkRecoveryCode(_ code: SecretValue) async throws
    func reviewRecoveryCodeRemoval() async throws -> ConsentAction.RecoveryRemove
    func removeRecoveryCode(_ reviewed: ConsentAction.RecoveryRemove) async throws
    /// The devices that wait now.
    func waitingDevices() async throws -> [WaitingDevice]
    /// Finds the waiting device that shows this code. Throws `.deviceCodeMismatch` when none does.
    func reviewDevice(withCode code: String) async throws -> ConsentAction.DeviceApprove
    /// Gives the device the account's key.
    func approveDevice(_ reviewed: ConsentAction.DeviceApprove) async throws
    /// Ends the request of a device from `waitingDevices`. It gets nothing.
    func denyDevice(id: String) async throws
}

/// The code that another device shows: 12 characters without I, L, O and U, in three groups.
public enum DeviceCode {
    static let length = 12
    private static let alphabet = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ")

    /// The one spelling of what a person typed: any case, with or without separators, and O, I and L for 0
    /// and 1. Nil when it can't be a code. The CLI compares it with the key of each waiting device.
    public static func normalized(_ typed: String) -> String? {
        let characters = typed.uppercased().compactMap { character -> Character? in
            switch character {
            case "-", "_", ".": nil
            case "O": "0"
            case "I", "L": "1"
            default: character.isWhitespace ? nil : character
            }
        }
        guard characters.count == length, characters.allSatisfy({ alphabet.contains($0) }) else { return nil }
        return stride(from: 0, to: length, by: 4).map { String(characters[$0..<($0 + 4)]) }.joined(separator: "-")
    }
}

/// The text that is saved or printed. The code is in it, so it is made only when the person asks for it.
public enum RecoverySheetText {
    public static let title = "Relic recovery code"
    public static let suggestedFileName = "Relic recovery code.txt"

    /// Without the account's line when nobody has said whose code it is.
    public static func make(code: SecretValue, email: String?, createdOn day: String) -> String {
        let account = email.flatMap { CLIDocument.visibleLabel($0) }.map { "Account: \($0)\n" } ?? ""
        return """
        \(title)

        \(code.reveal())

        \(account)Created: \(day)

        This code opens all secrets of the account and sets a new master password. Keep it
        where only you can get it. To use it, open https://withrelic.com/dashboard or run
        `relic unlock`. A newer code replaces it.

        """
    }

    /// Writes the text to a new file that only this account can read, then puts it in the place of a file
    /// with that name. The panel has asked about replacing it.
    public static func save(_ text: String, to path: String) throws(VaultError) {
        let directory = (path as NSString).deletingLastPathComponent
        let draft = (directory as NSString).appendingPathComponent(".relic-\(UUID().uuidString).tmp")
        let descriptor = open(draft, O_WRONLY | O_CREAT | O_EXCL, 0o600)
        guard descriptor >= 0 else { throw .invalidInput("The file couldn’t be written there. Choose another folder.") }
        let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: false)
        do {
            try file.write(contentsOf: Data(text.utf8))
            try file.synchronize()
            // Closes the descriptor.
            try file.close()
        } catch {
            try? file.close()
            unlink(draft)
            throw .invalidInput("The file couldn’t be written there. Choose another folder.")
        }
        guard rename(draft, path) == 0 else {
            unlink(draft)
            throw .invalidInput("The file couldn’t be written there. Choose another folder.")
        }
    }
}

enum RecoveryArguments {
    static let status = ["recovery", "status", "--json"]
    static let check = ["recovery", "check", "--stdin", "--json"]
    static let devices = ["device", "list", "--json"]

    static func create(_ mode: ConsentMode) -> [String] { ["recovery", "create", "--json"] + mode.options }
    static func remove(_ mode: ConsentMode) -> [String] { ["recovery", "remove", "--json"] + mode.options }

    /// The code is no secret. It proves which device asks, and Relic's server never gets it.
    static func approve(code: String, _ mode: ConsentMode) throws(VaultError) -> [String] {
        guard let code = DeviceCode.normalized(code) else { throw .deviceCodeMismatch }
        return ["device", "approve", "--json"] + mode.options + ["--", code]
    }

    static func deny(id: String) throws(VaultError) -> [String] {
        guard VaultListDecoder.isReference(id) else { throw .invalidInput("This device can’t be denied here.") }
        return ["device", "deny", "--json", "--", id]
    }
}

enum RecoveryDecoder {
    static let maxBytes = 64 * 1024
    static let maxDevices = 100

    private struct RawStatus: Decodable {
        struct Code: Decodable {
            let createdAt: Double
        }

        let hasKeys: Bool
        let recoveryCode: Code?
        let passkeys: Int
        let canUnlock: Bool

        private enum CodingKeys: String, CodingKey { case hasKeys, recoveryCode, passkeys, canUnlock }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            hasKeys = try container.decode(Bool.self, forKey: .hasKeys)
            // Only a null says that there is no code. A missing field is another document.
            recoveryCode = try container.decode(Code?.self, forKey: .recoveryCode)
            passkeys = try container.decode(Int.self, forKey: .passkeys)
            canUnlock = try container.decode(Bool.self, forKey: .canUnlock)
        }
    }

    private struct RawDevices: Decodable {
        struct Device: Decodable {
            let id: String
            let name: String
        }

        let devices: [CLIDocument.Row<Device>]
    }

    private struct RawCode: Decodable {
        let status: String
        let code: String
    }

    static func status(_ data: Data) throws(VaultListDecodingError) -> RecoveryStatus {
        let raw = try CLIDocument.decode(RawStatus.self, from: data, maxBytes: maxBytes)
        guard raw.passkeys >= 0 else { throw .invalidField("passkeys") }
        return RecoveryStatus(hasKeys: raw.hasKeys, codeCreatedAt: raw.recoveryCode.map { date(milliseconds: $0.createdAt) },
                              passkeys: raw.passkeys, canUnlock: raw.canUnlock)
    }

    static func devices(_ data: Data) throws(VaultListDecodingError) -> [WaitingDevice] {
        let rows = try CLIDocument.decode(RawDevices.self, from: data, maxBytes: maxBytes).devices.prefix(maxDevices)
        let devices = rows.compactMap(\.value).filter { VaultListDecoder.isReference($0.id) }
            .map { WaitingDevice(id: $0.id, name: CLIDocument.label($0.name)) }
        try CLIDocument.requireReadableRows(devices.count, of: rows.count)
        return devices
    }

    /// Eight groups of four, or the document isn't the one this app knows.
    static func newCode(_ data: Data) throws(VaultListDecodingError) -> SecretValue {
        let raw = try CLIDocument.decode(RawCode.self, from: data, maxBytes: maxBytes)
        guard raw.status == "created", raw.code.wholeMatch(of: #/[0-9A-Z]{4}(?:-[0-9A-Z]{4}){7}/#) != nil
        else { throw .invalidField("code") }
        return SecretValue(raw.code)
    }

    static func date(milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }
}

extension RelicCLIClient: RecoveryClient {
    public func recoveryStatus() async throws -> RecoveryStatus {
        let result = try await execute(arguments: RecoveryArguments.status, input: nil,
                                       timeout: limits.timeout(requests: 2), outputLimit: RecoveryDecoder.maxBytes)
        guard result.status == 0 else { throw Self.failure(of: result) }
        guard let status = try? RecoveryDecoder.status(result.stdout) else { throw VaultError.invalidOutput }
        return status
    }

    public func reviewNewRecoveryCode() async throws -> ConsentAction.RecoveryCreate {
        let action = try await review(RecoveryArguments.create(.review), timeout: limits.timeout(requests: 3))
        guard let action else { throw VaultError.unsupportedCLI }
        guard case .recoveryCreate(let new) = action else { throw VaultError.invalidOutput }
        return new
    }

    public func createRecoveryCode(_ reviewed: ConsentAction.RecoveryCreate) async throws -> SecretValue {
        var result = try await consented(RecoveryArguments.create(.desktop), for: .recoveryCreate(reviewed),
                                         timeout: limits.timeout(requests: 4), outputLimit: limits.changeOutputLimit)
        // The output gets no second name, as in `secretValue`.
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        guard let code = try? RecoveryDecoder.newCode(result.stdout) else { throw VaultError.outcomeUnknown }
        return code
    }

    public func checkRecoveryCode(_ code: SecretValue) async throws {
        let report = try await sendPasswords(["recoveryCode": code], to: RecoveryArguments.check, requests: 2,
                                             formCodes: ["invalid_option"])
        guard report.status == "valid" else { throw VaultError.invalidOutput }
    }

    public func reviewRecoveryCodeRemoval() async throws -> ConsentAction.RecoveryRemove {
        let action = try await review(RecoveryArguments.remove(.review), timeout: limits.timeout(requests: 3))
        guard let action else { throw VaultError.unsupportedCLI }
        guard case .recoveryRemove(let removal) = action else { throw VaultError.invalidOutput }
        return removal
    }

    public func removeRecoveryCode(_ reviewed: ConsentAction.RecoveryRemove) async throws {
        let result = try await consented(RecoveryArguments.remove(.desktop), for: .recoveryRemove(reviewed),
                                         timeout: limits.timeout(requests: 4), outputLimit: limits.changeOutputLimit)
        guard try changeReport(result).status == "removed" else { throw VaultError.outcomeUnknown }
    }

    public func waitingDevices() async throws -> [WaitingDevice] {
        let result = try await execute(arguments: RecoveryArguments.devices, input: nil,
                                       timeout: limits.timeout(requests: 1), outputLimit: RecoveryDecoder.maxBytes)
        guard result.status == 0 else { throw Self.failure(of: result) }
        guard let devices = try? RecoveryDecoder.devices(result.stdout) else { throw VaultError.invalidOutput }
        return devices
    }

    public func reviewDevice(withCode code: String) async throws -> ConsentAction.DeviceApprove {
        let arguments = try RecoveryArguments.approve(code: code, .review)
        guard let action = try await review(arguments, timeout: limits.timeout(requests: 3))
        else { throw VaultError.unsupportedCLI }
        // The CLI computes the code from the key that gets the account's key. It has to be what the person typed.
        guard case .deviceApprove(let device) = action, let sent = DeviceCode.normalized(code),
              Self.isSameText(device.code, sent)
        else { throw VaultError.invalidOutput }
        return device
    }

    public func approveDevice(_ reviewed: ConsentAction.DeviceApprove) async throws {
        let result = try await consented(try RecoveryArguments.approve(code: reviewed.code, .desktop),
                                         for: .deviceApprove(reviewed), timeout: limits.timeout(requests: 4),
                                         outputLimit: limits.changeOutputLimit)
        guard try changeReport(result).status == "approved" else { throw VaultError.outcomeUnknown }
    }

    public func denyDevice(id: String) async throws {
        let arguments = try RecoveryArguments.deny(id: id)
        let result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 2),
                              outputLimit: limits.changeOutputLimit)
        }
        try requireChange(result)
        guard try changeReport(result).status == "denied" else { throw VaultError.outcomeUnknown }
    }
}
