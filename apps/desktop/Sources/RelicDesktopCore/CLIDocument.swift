import Foundation

/// Shared by the decoders of the CLI's JSON documents.
///
/// A document that isn't JSON, has another shape, or is over a cap is refused as a whole. A row that
/// breaks a rule is left out and counted, so one odd row doesn't hide the others. When every row
/// breaks a rule, the document isn't the one this app knows, and it is refused too.
enum CLIDocument {
    /// One row of a list. Nil when its fields are missing or have the wrong type.
    struct Row<Value: Decodable>: Decodable {
        let value: Value?

        init(from decoder: any Decoder) throws {
            value = try? decoder.singleValueContainer().decode(Value.self)
        }
    }

    static func decode<Document: Decodable>(
        _ type: Document.Type, from data: Data, maxBytes: Int
    ) throws(VaultListDecodingError) -> Document {
        guard data.count <= maxBytes else { throw .tooLarge }
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw .malformed
        }
    }

    static func requireReadableRows(_ readable: Int, of total: Int) throws(VaultListDecodingError) {
        guard readable > 0 || total == 0 else { throw .malformed }
    }

    /// The CLI prints times with `toISOString()`: `2026-01-31T12:00:00.000Z`.
    static func date(_ text: String) throws(VaultListDecodingError) -> Date {
        let pattern = Array("0000-00-00T00:00:00.000Z".utf8)
        let matches = text.utf8.count == pattern.count && zip(text.utf8, pattern).allSatisfy { byte, expected in
            expected == 0x30 ? (0x30...0x39).contains(byte) : byte == expected
        }
        guard matches, let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text)
        else { throw .invalidField("date") }
        return date
    }

    /// Text that is only shown, such as an email address.
    static func label(_ text: String) -> String {
        VaultListDecoder.displaySafe(String(text.prefix(320)))
    }

    /// Nil for text that would show as nothing, where `label` says "Untitled".
    static func visibleLabel(_ text: String) -> String? {
        VaultListDecoder.hasVisibleScalar(text.prefix(320)) ? label(text) : nil
    }

    /// Whether an email shows exactly as it is. A space or a character that can't be seen, such as a zero-width
    /// one, makes it look like another email. `label` keeps those.
    static func isPlainlyVisible(email: String) -> Bool {
        visibleLabel(email) == email && email.unicodeScalars.allSatisfy {
            let properties = $0.properties
            return properties.generalCategory != .format && !properties.isWhitespace && !properties.isDefaultIgnorableCodePoint
        }
    }
}
