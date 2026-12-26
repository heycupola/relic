import Foundation

/// An environment as the secret commands address it: by its exact name.
public struct EnvironmentAddress: Hashable, Sendable {
    public let projectID: String
    public let environment: String

    public init(projectID: String, environment: String) {
        self.projectID = projectID
        self.environment = environment
    }
}

/// A secret as the CLI addresses it. Names and the key are the exact ones that the CLI printed.
public struct SecretAddress: Hashable, Sendable {
    public let projectID: String
    public let environment: String
    /// Nil for the root.
    public let folder: String?
    public let key: String

    public init(projectID: String, environment: String, folder: String? = nil, key: String) {
        self.projectID = projectID
        self.environment = environment
        self.folder = folder
        self.key = key
    }
}

/// What a rotation policy applies to. The CLI changes the whole environment when the key is missing,
/// so the two are never told apart by an empty key.
public enum RotationTarget: Hashable, Sendable {
    case secret(SecretAddress)
    case environment(EnvironmentAddress)
}

public struct OrganizationPlacement: Hashable, Sendable {
    public let organizationID: String
    /// Nil leaves the choice to the CLI.
    public let access: OrganizationAccess?

    public init(organizationID: String, access: OrganizationAccess? = nil) {
        self.organizationID = organizationID
        self.access = access
    }
}

/// The argument array of every project command: `command --json --long=value … -- positional …`.
/// A name such as `--yes` is only text after `=` or `--`. Throws before anything is started when
/// a part can't be sent. No function here takes a secret value.
enum ProjectArguments {
    static let detailsOption = "--details"
    static let createOnlyOption = "--create-only"
    static let versionOption = "--version"
    static let auditOption = "--audit"
    static let maxNewNameLength = 200

    static let account = ["whoami", "--json"]
    static let organizations = ["org", "list", "--json"]

    // MARK: Reading

    static func projects(id: String? = nil) throws(VaultError) -> [String] {
        guard let id else { return ["projects", "--json"] }
        return ["projects", "--json", "--project=\(try reference(id))"]
    }

    static func secrets(in address: EnvironmentAddress, details: Bool) throws(VaultError) -> [String] {
        ["secrets", "--json"] + (details ? [detailsOption] : []) + (try location(address))
    }

    static func rotationStatus(projectID: String) throws(VaultError) -> [String] {
        ["rotation", "status", "--json", "--project=\(try reference(projectID))"]
    }

    /// `audited` records the read in the project's activity log.
    static func secretValue(_ address: SecretAddress, audited: Bool) throws(VaultError) -> [String] {
        ["secrets", "get", "--json"] + (audited ? [auditOption] : []) + (try location(address))
            + ["--", try existingKey(address.key)]
    }

    static func history(_ address: SecretAddress) throws(VaultError) -> [String] {
        ["history", "--json"] + (try location(address)) + ["--", try existingKey(address.key)]
    }

    /// `only` false asks for the values of all versions, for a CLI that can't print one alone.
    static func versionValue(_ address: SecretAddress, version: Int, only: Bool,
                             audited: Bool) throws(VaultError) -> [String] {
        ["history", "--json", "--reveal", "--yes"] + (only ? ["\(versionOption)=\(try versionNumber(version))"] : [])
            + (audited ? [auditOption] : []) + (try location(address)) + ["--", try existingKey(address.key)]
    }

    // MARK: Secrets

    static func setSecret(_ address: SecretAddress, scope: SecretScope?, createOnly: Bool) throws(VaultError) -> [String] {
        ["secrets", "set", "--json"] + (createOnly ? [createOnlyOption] : []) + (try location(address))
            + (scope.map { ["--scope=\($0.rawValue)"] } ?? []) + ["--", try settableKey(address.key)]
    }

    static func setScope(_ scope: SecretScope, of address: SecretAddress) throws(VaultError) -> [String] {
        ["secrets", "scope", "--json"] + (try location(address)) + ["--", try existingKey(address.key), scope.rawValue]
    }

    static func deleteSecret(_ address: SecretAddress) throws(VaultError) -> [String] {
        ["secrets", "delete", "--json", "--yes"] + (try location(address)) + ["--", try existingKey(address.key)]
    }

    static func restoreSecret(_ address: SecretAddress, version: Int) throws(VaultError) -> [String] {
        ["rollback", "--json", "--yes", "--to=\(try versionNumber(version))"] + (try location(address))
            + ["--", try existingKey(address.key)]
    }

    static func rotationPolicy(_ target: RotationTarget, everyDays days: Int?) throws(VaultError) -> [String] {
        var arguments = ["rotation", "clear", "--json"]
        if let days {
            let range = RotationReportDecoder.intervalRange
            guard range.contains(days) else {
                throw .invalidInput("Choose between \(range.lowerBound) and \(range.upperBound) days.")
            }
            arguments = ["rotation", "set", "--json", "--every=\(days)"]
        }
        switch target {
        case .secret(let address):
            return arguments + (try location(address)) + ["--", try existingKey(address.key)]
        case .environment(let address):
            return arguments + (try location(address))
        }
    }

    // MARK: Environments and folders

    static func createEnvironment(named name: String, projectID: String) throws(VaultError) -> [String] {
        ["environment", "create", "--json", "--project=\(try reference(projectID))", "--", try newName(name)]
    }

    static func renameEnvironment(_ id: String, projectID: String, to name: String) throws(VaultError) -> [String] {
        ["environment", "rename", "--json", "--project=\(try reference(projectID))",
         "--", try reference(id), try newName(name)]
    }

    static func deleteEnvironment(_ id: String, projectID: String) throws(VaultError) -> [String] {
        ["environment", "delete", "--json", "--yes", "--project=\(try reference(projectID))", "--", try reference(id)]
    }

    static func createFolder(named name: String, environmentID: String, projectID: String) throws(VaultError) -> [String] {
        ["folder", "create", "--json", "--project=\(try reference(projectID))",
         "--environment=\(try reference(environmentID))", "--", try newName(name)]
    }

    static func renameFolder(_ id: String, environmentID: String, projectID: String,
                             to name: String) throws(VaultError) -> [String] {
        ["folder", "rename", "--json", "--project=\(try reference(projectID))",
         "--environment=\(try reference(environmentID))", "--", try reference(id), try newName(name)]
    }

    static func deleteFolder(_ id: String, environmentID: String, projectID: String) throws(VaultError) -> [String] {
        ["folder", "delete", "--json", "--yes", "--project=\(try reference(projectID))",
         "--environment=\(try reference(environmentID))", "--", try reference(id)]
    }

    // MARK: Projects

    static func createProject(named name: String, in organization: OrganizationPlacement?,
                              priceConfirmed: Bool) throws(VaultError) -> [String] {
        ["project", "create", "--json"] + (priceConfirmed ? ["--yes"] : [])
            + (try placement(organization)) + ["--", try newName(name)]
    }

    static func renameProject(_ id: String, to name: String) throws(VaultError) -> [String] {
        ["project", "rename", "--json", "--", try reference(id), try newName(name)]
    }

    static func archiveProject(_ id: String) throws(VaultError) -> [String] {
        ["project", "archive", "--json", "--yes", "--", try reference(id)]
    }

    /// Without `priceConfirmed` it answers with the price when it costs money.
    static func unarchiveProject(_ id: String, priceConfirmed: Bool) throws(VaultError) -> [String] {
        ["project", "unarchive", "--json"] + (priceConfirmed ? ["--yes"] : []) + ["--", try reference(id)]
    }

    static func moveProject(_ id: String, to organization: OrganizationPlacement) throws(VaultError) -> [String] {
        ["project", "move", "--json", "--yes"] + (try placement(organization)) + ["--", try reference(id)]
    }

    static func setOrganizationAccess(_ access: OrganizationAccess, ofProject id: String) throws(VaultError) -> [String] {
        ["project", "access", "--json", "--", try reference(id), access.rawValue]
    }

    // MARK: Parts

    private static func location(_ address: EnvironmentAddress) throws(VaultError) -> [String] {
        ["--project=\(try reference(address.projectID))",
         "--environment=\(try existingName(address.environment, "environment"))"]
    }

    private static func location(_ address: SecretAddress) throws(VaultError) -> [String] {
        let environment = try location(EnvironmentAddress(projectID: address.projectID, environment: address.environment))
        guard let folder = address.folder else { return environment }
        // The CLI reads an empty folder as the root, so an empty name must not get this far.
        return environment + ["--folder=\(try existingName(folder, "folder"))"]
    }

    private static func placement(_ organization: OrganizationPlacement?) throws(VaultError) -> [String] {
        guard let organization else { return [] }
        return ["--org=\(try reference(organization.organizationID))"]
            + (organization.access.map { ["--access=\($0.rawValue)"] } ?? [])
    }

    private static func reference(_ id: String) throws(VaultError) -> String {
        guard VaultListDecoder.isReference(id) else { throw .invalidInput("That isn't a valid reference.") }
        return id
    }

    private static func versionNumber(_ version: Int) throws(VaultError) -> Int {
        guard version > 0 else { throw .invalidInput("That isn't a valid version.") }
        return version
    }

    private static func existingName(_ name: String, _ kind: String) throws(VaultError) -> String {
        guard ListedName.isArgument(name) else {
            throw .invalidInput("This \(kind)'s name is empty, too long or has control characters. Rename it first.")
        }
        return name
    }

    /// The backend doesn't enforce the key rule, so a listed key can be almost anything.
    private static func existingKey(_ key: String) throws(VaultError) -> String {
        guard ListedName.isArgument(key) else {
            throw .invalidInput("This secret's name is empty, too long or has control characters.")
        }
        return key
    }

    /// `secrets set` applies the rule to existing keys too.
    private static func settableKey(_ key: String) throws(VaultError) -> String {
        guard SecretKeyRule.violation(of: key) == nil else {
            throw .invalidInput(
                "Use only letters, digits and underscores, at most \(SecretKeyRule.maxLength), and don't start with a digit.")
        }
        return key
    }

    private static func newName(_ name: String) throws(VaultError) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw .invalidInput("Enter a name.") }
        guard trimmed.count <= maxNewNameLength, trimmed.utf8.count <= ListedName.maxBytes else {
            throw .invalidInput("Names can be at most \(maxNewNameLength) characters.")
        }
        guard !trimmed.unicodeScalars.contains(where: VaultListDecoder.isUnsafeScalar) else {
            throw .invalidInput("Names can't contain line breaks or control characters.")
        }
        return trimmed
    }
}
