import Foundation

/// The argument array of every command for one vault item, in the form of `ProjectArguments`. No
/// function here takes a field's value.
enum VaultArguments {
    static let mergeOption = "--merge"

    static func show(_ id: String) throws(VaultError) -> [String] {
        ["vault", "show", "--json", "--", try reference(id)]
    }

    /// Reads the ticket from stdin and prints the field's value.
    static func reveal(_ field: String, of id: String) throws(VaultError) -> [String] {
        guard VaultDetailDecoder.isFieldName(field) else { throw .invalidInput("That isn't a valid field.") }
        return ["vault", "reveal", "--json", "--desktop", "--stdin", "--", try reference(id), field]
    }

    /// `--merge` keeps every field that isn't sent. The form without it replaces the whole item and is
    /// never used.
    static func update(_ id: String, ifRevision revision: Int) throws(VaultError) -> [String] {
        guard revision > 0 else { throw .invalidInput("That isn't a valid revision.") }
        return ["vault", "update", "--json", "--stdin", mergeOption, "--if-revision=\(revision)", "--", try reference(id)]
    }

    static func delete(_ id: String) throws(VaultError) -> [String] {
        ["vault", "delete", "--json", "--yes", "--", try reference(id)]
    }

    static func expiry(_ date: Date?, of id: String) throws(VaultError) -> [String] {
        guard let date else { return ["vault", "expiry", "--json", "--clear", "--", try reference(id)] }
        return ["vault", "expiry", "--json", "--at=\(date.ISO8601Format())", "--", try reference(id)]
    }

    static func link(_ link: NewVaultLink, of id: String, mode: ConsentMode = .plain) throws(VaultError) -> [String] {
        guard SecretKeyRule.violation(of: link.variable) == nil else {
            throw .invalidInput(
                "Use only letters, digits and underscores, at most \(SecretKeyRule.maxLength), and don't start with a digit.")
        }
        guard VaultLink.accepts(environmentNamed: link.environment) else {
            throw .invalidInput("Links go to an environment named dev, development or local.")
        }
        guard VaultDetailDecoder.isFieldName(link.field), link.field != "expires_at" else {
            throw .invalidInput("This field can’t be linked.")
        }
        return ["vault", "link", "--json"] + mode.options
            + ["--as=\(link.variable)", "--field=\(link.field)",
               "--environment=\(try ProjectArguments.existingName(link.environment, "environment"))",
               "--project=\(try ProjectArguments.reference(link.projectID))"]
            + (try named(link.folder, option: "folder"))
            + (link.replacesExisting ? ["--override"] : []) + ["--", try reference(id)]
    }

    static func unlink(_ link: VaultLink, of id: String) throws(VaultError) -> [String] {
        guard VaultDetailDecoder.isOutputKey(link.variable), VaultDetailDecoder.isFieldName(link.field) else {
            throw .invalidInput("That isn't a valid link.")
        }
        return ["vault", "unlink", "--json", "--as=\(link.variable)",
                "--environment=\(try ProjectArguments.existingName(link.place.environment.exact, "environment"))",
                "--field=\(link.field)", "--project=\(try ProjectArguments.reference(link.projectId))"]
            + (try named(link.place.folder?.exact, option: "folder"))
            + (try named(link.place.profile?.exact, option: "profile")) + ["--", try reference(id)]
    }

    private static func named(_ name: String?, option: String) throws(VaultError) -> [String] {
        guard let name else { return [] }
        return ["--\(option)=\(try ProjectArguments.existingName(name, option))"]
    }

    private static func reference(_ id: String) throws(VaultError) -> String {
        // The IDs are the CLI's own UUIDs. None starts with a dash.
        guard VaultListDecoder.isReference(id), !id.hasPrefix("-") else {
            throw .invalidInput("That isn't a valid item reference.")
        }
        return id
    }
}
