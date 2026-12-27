/// Commands that a person runs in Terminal, as text to copy. They hold fixed words, IDs, field names and the
/// names of environments, folders and previews, and no value. IDs and field names go in as they are, because
/// they have only letters, digits, dashes and underscores. A name goes in bare when it is a plain word, and
/// otherwise between single quotes. So a shell reads every part as text and nothing else. Nil when a part
/// can't be written that way.
public enum TerminalCommand {
    public static func approveAccess(_ requestID: String) -> String? {
        command("relic access approve", [requestID])
    }

    public static func revealField(_ field: String, ofItem id: String) -> String? {
        command("relic vault reveal", [id, field])
    }

    /// The start of a command that runs with a received share. The person types their own one after it. The CLI
    /// reads what follows `--` as that command, so an ID that starts with a dash can't be passed.
    public static func useShare(_ id: String) -> String? {
        guard VaultListDecoder.isReference(id), !id.hasPrefix("-") else { return nil }
        return "relic env use \(id) -- "
    }

    /// The start of a command that gets the place's secrets. The person types their own one after it.
    public static func run(in place: PlaceAddress) -> String? {
        location(place).map { "relic run \($0) -- " }
    }

    /// The start of a command that runs with a preview. The app itself never runs with one.
    public static func runPreview(_ name: String, inProject id: String) -> String? {
        guard PreviewRules.isName(name), VaultListDecoder.isReference(id), !id.hasPrefix("-") else { return nil }
        return "relic env run \(name) -p \(id) -- "
    }

    /// Opens a shell that has the place's secrets.
    public static func shell(in place: PlaceAddress) -> String? {
        location(place).map { "relic shell \($0)" }
    }

    /// Nil unless the ID is what the CLI takes here: a lowercase UUID, version 4.
    public static func connect(toItem id: String) -> String? {
        isItemID(id) ? "relic connect \(id)" : nil
    }

    private static func location(_ place: PlaceAddress) -> String? {
        guard VaultListDecoder.isReference(place.projectID), !place.projectID.hasPrefix("-"),
              let environment = option("-e", "--environment", place.environment) else { return nil }
        let words = "-p \(place.projectID) \(environment)"
        guard let name = place.folder else { return words }
        return option("-f", "--folder", name).map { "\(words) \($0)" }
    }

    /// The quoted form has `=`, so a name that starts with a dash is no option.
    private static func option(_ short: String, _ long: String, _ name: String) -> String? {
        if isPlain(name) { return "\(short) \(name)" }
        return isQuotable(name) ? "\(long)='\(name)'" : nil
    }

    private static func isPlain(_ name: String) -> Bool {
        guard (1...128).contains(name.utf8.count), let first = name.utf8.first,
              first != UInt8(ascii: "-"), first != UInt8(ascii: ".") else { return false }
        return name.utf8.allSatisfy { byte in
            switch byte {
            case UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "a")...UInt8(ascii: "z"),
                 UInt8(ascii: "0")...UInt8(ascii: "9"), UInt8(ascii: "_"), UInt8(ascii: "."), UInt8(ascii: "-"): true
            default: false
            }
        }
    }

    /// Between single quotes a shell reads everything up to the next single quote as it is. A backslash isn't
    /// text there in every shell, and neither is an exclamation mark: fish reads the one as an escape, and csh
    /// looks the other up in its history.
    private static func isQuotable(_ name: String) -> Bool {
        (1...255).contains(name.utf8.count) && name.unicodeScalars.first != " " && name.unicodeScalars.last != " "
            && name.unicodeScalars.allSatisfy(isQuotable)
    }

    private static func isQuotable(_ scalar: Unicode.Scalar) -> Bool {
        if scalar.isASCII { return (0x20...0x7E).contains(scalar.value) && !["'", "\\", "!"].contains(scalar) }
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
             .nonspacingMark, .spacingMark, .enclosingMark,
             .decimalNumber, .letterNumber, .otherNumber,
             .connectorPunctuation, .dashPunctuation, .openPunctuation, .closePunctuation, .initialPunctuation,
             .finalPunctuation, .otherPunctuation,
             .mathSymbol, .currencySymbol, .modifierSymbol, .otherSymbol:
            return true
        default:
            return false
        }
    }

    /// The pattern of `relic connect`. In `form`, "0" stands for a hexadecimal digit and "8" for 8, 9, a or b.
    private static func isItemID(_ id: String) -> Bool {
        let form = "00000000-0000-4000-8000-000000000000".utf8
        return id.utf8.count == form.count && zip(id.utf8, form).allSatisfy { byte, expected in
            switch expected {
            case UInt8(ascii: "0"): "0123456789abcdef".utf8.contains(byte)
            case UInt8(ascii: "8"): "89ab".utf8.contains(byte)
            default: byte == expected
            }
        }
    }

    private static func command(_ words: String, _ parts: [String]) -> String? {
        guard parts.allSatisfy(VaultListDecoder.isReference) else { return nil }
        // Without `--` the CLI would read a part that starts with a dash as an option.
        let separator = parts.contains { $0.hasPrefix("-") } ? ["--"] : []
        return ([words] + separator + parts).joined(separator: " ")
    }
}
