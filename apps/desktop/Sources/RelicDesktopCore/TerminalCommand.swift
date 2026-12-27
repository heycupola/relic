/// Commands that a person runs in Terminal, as text to copy. They hold fixed words, IDs and field names
/// only, and nothing that a shell reads as more than text. Nil when a part isn't one of these.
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

    private static func command(_ words: String, _ parts: [String]) -> String? {
        guard parts.allSatisfy(VaultListDecoder.isReference) else { return nil }
        // Without `--` the CLI would read a part that starts with a dash as an option.
        let separator = parts.contains { $0.hasPrefix("-") } ? ["--"] : []
        return ([words] + separator + parts).joined(separator: " ")
    }
}
