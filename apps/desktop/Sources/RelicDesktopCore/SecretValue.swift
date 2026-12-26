import Darwin
import Foundation

/// A secret value in memory. It prints as redacted everywhere, can't be encoded, and overwrites its
/// bytes when the last copy goes away. Strings made by `reveal()` can't be overwritten, so make them late.
public struct SecretValue: Sendable, Equatable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    /// The CLI's limit, in UTF-16 units. That is at most 30,000 bytes, below its 40,002 for stdin.
    public static let maxLength = 10_000

    private final class Storage: @unchecked Sendable {
        /// Written only in `init` and `deinit`.
        let bytes: UnsafeMutableRawBufferPointer

        init(_ text: String) {
            // Straight into the buffer: an array in between would leave a copy that nobody overwrites.
            bytes = .allocate(byteCount: text.utf8.count, alignment: 1)
            bytes.copyBytes(from: text.utf8)
        }

        deinit {
            if let base = bytes.baseAddress { _ = memset_s(base, bytes.count, 0, bytes.count) }
            bytes.deallocate()
        }
    }

    private let storage: Storage

    public init(_ text: String) {
        storage = Storage(text)
    }

    public var isEmpty: Bool { storage.bytes.isEmpty }

    /// The plaintext, for the screen or the clipboard.
    public func reveal() -> String {
        String(decoding: storage.bytes, as: UTF8.self)
    }

    public static func == (left: SecretValue, right: SecretValue) -> Bool {
        left.storage.bytes.elementsEqual(right.storage.bytes)
    }

    public var description: String { OutputSanitizer.redaction }
    public var debugDescription: String { OutputSanitizer.redaction }
    public var customMirror: Mirror { Mirror(self, children: [:]) }

    /// The exact bytes for the stdin of `relic secrets set`. The CLI removes one line ending
    /// (`\n` or `\r\n`) from the end, so one is added that it can take away.
    func stdinPayload() throws(VaultError) -> Data {
        guard !isEmpty else { throw .invalidInput("Enter a value.") }
        guard reveal().utf16.count <= Self.maxLength else {
            throw .invalidInput("Values can be at most \(Self.maxLength) characters.")
        }
        // The CLI's UTF-8 decoder would drop it without a word.
        guard !storage.bytes.starts(with: [0xEF, 0xBB, 0xBF]) else {
            throw .invalidInput("The value starts with an invisible byte order mark. Remove it and try again.")
        }
        let lineEnding: [UInt8] = storage.bytes.last == 0x0D ? [0x0D, 0x0A] : [0x0A]
        var payload = Data(capacity: storage.bytes.count + lineEnding.count)
        payload.append(contentsOf: storage.bytes)
        payload.append(contentsOf: lineEnding)
        return payload
    }
}

/// The current value of one secret, as `relic secrets get --json` prints it.
public struct RevealedSecret: Equatable, Sendable {
    public let value: SecretValue
    /// Nil for a scope or a type this app doesn't know.
    public let scope: SecretScope?
    public let valueType: SecretValueType?

    public init(value: SecretValue, scope: SecretScope? = nil, valueType: SecretValueType? = nil) {
        self.value = value
        self.scope = scope
        self.valueType = valueType
    }
}

public enum RevealedSecretDecoder {
    /// A value of the CLI's maximum length takes at most 60,000 bytes as escaped JSON. Other
    /// clients can store longer ones.
    public static let defaultMaxBytes = 1024 * 1024

    private struct Raw: Decodable {
        let projectId: String
        let environment: String
        let folder: String?
        let key: String
        let value: String
        let scope: String
        let valueType: String
    }

    public static func decode(
        _ data: Data, expecting address: SecretAddress, maxBytes: Int = defaultMaxBytes
    ) throws(VaultListDecodingError) -> RevealedSecret {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.projectId == address.projectID else { throw .invalidField("projectId") }
        guard raw.environment == address.environment else { throw .invalidField("environment") }
        guard raw.folder == address.folder else { throw .invalidField("folder") }
        guard raw.key == address.key else { throw .invalidField("key") }
        return RevealedSecret(
            value: SecretValue(raw.value),
            scope: SecretScope(rawValue: raw.scope),
            valueType: SecretValueType(rawValue: raw.valueType)
        )
    }
}
