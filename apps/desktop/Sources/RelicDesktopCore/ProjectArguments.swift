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

/// The root of an environment without its folders, or one of its folders, by their exact names.
public struct PlaceAddress: Hashable, Sendable {
    public let projectID: String
    public let environment: String
    /// Nil for the root.
    public let folder: String?

    public init(projectID: String, environment: String, folder: String? = nil) {
        self.projectID = projectID
        self.environment = environment
        self.folder = folder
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

    static func organizationProjects(_ id: String) throws(VaultError) -> [String] {
        ["org", "projects", "--json", "--org=\(try reference(id))"]
    }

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

    /// Text is what the CLI takes for a new secret, so only the two other types are named. An existing
    /// secret keeps its type while the new value fits.
    static func setSecret(_ address: SecretAddress, scope: SecretScope?, type: SecretValueType? = nil,
                          createOnly: Bool) throws(VaultError) -> [String] {
        let typed = type.flatMap { $0 == .string ? nil : ["--type=\($0.rawValue)"] } ?? []
        return ["secrets", "set", "--json"] + (createOnly ? [createOnlyOption] : []) + (try location(address))
            + (scope.map { ["--scope=\($0.rawValue)"] } ?? []) + typed + ["--", try settableKey(address.key)]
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

    // MARK: Files

    static func importPlan(of path: String, into place: EnvironmentPlace) throws(VaultError) -> [String] {
        ["import", "--json", "--dry-run"] + (try location(place)) + ["--", try filePath(path)]
    }

    /// `existing` is nil when the plan had no conflicts. The CLI then refuses to write if it finds one.
    static func importSecrets(from path: String, into place: EnvironmentPlace,
                              existing: ExistingSecrets?) throws(VaultError) -> [String] {
        let choice: [String] = switch existing {
        case .replace: ["--overwrite"]
        case .keep: ["--skip-existing"]
        case nil: []
        }
        return ["import", "--json", "--yes"] + choice + (try location(place)) + ["--", try filePath(path)]
    }

    /// Always with `--output`: without it the CLI prints every value. `--json` is the file's format. The save
    /// panel has asked about a file that exists, so `--yes` is always there.
    static func exportSecrets(of place: EnvironmentPlace, as format: ExportFormat, to path: String) throws(VaultError) -> [String] {
        ["export"] + (format == .json ? ["--json"] : []) + ["--yes"] + (try location(place))
            + ["--output=\(try filePath(path))"]
    }

    /// The CLI would start a relative path at the working directory, and can repeat a path in a message.
    static func filePath(_ path: String) throws(VaultError) -> String {
        guard path.hasPrefix("/") else { throw .invalidInput("Choose the file again. Its path isn't absolute.") }
        guard ListedName.isArgument(path) else {
            throw .invalidInput("This file can't be used. Its path is too long or has a line break or another control character.")
        }
        return path
    }

    // MARK: Timeline

    /// By name: CLI 0.16.1 takes no ID here.
    static func timeline(of place: PlaceAddress, at: Date, now: Date = Date()) throws(VaultError) -> [String] {
        ["timeline", "--json"] + (try location(place)) + ["--at=\(try time(at, before: now))"]
    }

    /// The names are one argument after `=`, so one that starts with a dash is no option.
    static func restoreTimeline(_ keys: [String], of place: PlaceAddress, at: Date,
                                now: Date = Date()) throws(VaultError) -> [String] {
        guard !keys.isEmpty else { throw .invalidInput("Choose a secret to restore.") }
        guard keys.count <= TimelineComparison.maxRestored else {
            throw .invalidInput("A restore takes at most \(TimelineComparison.maxRestored) secrets at a time.")
        }
        guard keys.allSatisfy(TimelineRestore.canName), Set(keys.map { Array($0.utf8) }).count == keys.count else {
            throw .invalidInput("One of these secrets can’t be restored here.")
        }
        return ["timeline", "--json", "--yes"] + (try location(place))
            + ["--at=\(try time(at, before: now))", "--restore=\(keys.joined(separator: ","))"]
    }

    static func wholeSeconds(_ date: Date) -> Date {
        Date(timeIntervalSince1970: date.timeIntervalSince1970.rounded(.down))
    }

    /// "2026-12-01T09:30:00Z".
    private static func time(_ date: Date, before now: Date) throws(VaultError) -> String {
        let date = wholeSeconds(date)
        guard date.timeIntervalSince1970 > 0, date < now else { throw .invalidInput("Choose a time in the past.") }
        return date.formatted(.iso8601)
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

    // MARK: People

    static func limits(projectID: String?) throws(VaultError) -> [String] {
        guard let projectID else { return ["limits", "--json"] }
        return ["limits", "--json", "--project=\(try reference(projectID))"]
    }

    static func collaborators(projectID: String) throws(VaultError) -> [String] {
        ["member", "list", "--json", "--project=\(try reference(projectID))"]
    }

    /// `role` is for an organization's project only. Without `priceConfirmed` it answers with the price
    /// when it costs money. A review names no price, so it never has `priceConfirmed`.
    static func addCollaborator(_ email: String, role: CollaboratorRole?, projectID: String, priceConfirmed: Bool,
                                mode: ConsentMode = .plain) throws(VaultError) -> [String] {
        ["member", "add", "--json"] + mode.options + (priceConfirmed ? ["--yes"] : [])
            + (try role.map { role throws(VaultError) in ["--role=\(try givable(role))"] } ?? [])
            + ["--project=\(try reference(projectID))", "--", try self.email(email)]
    }

    static func setRole(_ role: CollaboratorRole, share: String, projectID: String) throws(VaultError) -> [String] {
        ["member", "role", "--json", "--project=\(try reference(projectID))",
         "--", try reference(share), try givable(role)]
    }

    /// Always with a new key: `--no-rotate` would leave the person a key that still opens everything.
    static func removeCollaborator(_ share: String, projectID: String) throws(VaultError) -> [String] {
        ["member", "remove", "--json", "--yes", "--project=\(try reference(projectID))", "--", try reference(share)]
    }

    static let allowedEmails = ["member", "allowed", "--json"]

    static func allowEmail(_ email: String) throws(VaultError) -> [String] {
        ["member", "allow", "--json", "--", try self.email(email)]
    }

    static func disallowEmail(_ email: String) throws(VaultError) -> [String] {
        ["member", "disallow", "--json", "--", try self.email(email)]
    }

    static let environmentShares = ["env", "shares", "--json"]

    /// There is no plain way to run this one or a refresh, so `mode` has no default.
    static func shareEnvironment(_ address: EnvironmentAddress, with email: String,
                                 mode: ConsentMode) throws(VaultError) -> [String] {
        ["env", "share", "--json"] + mode.options + (try location(address)) + ["--", try self.email(email)]
    }

    static func refreshShare(_ id: String, mode: ConsentMode) throws(VaultError) -> [String] {
        ["env", "refresh", "--json"] + mode.options + ["--", try reference(id)]
    }

    /// The owner ends the share with it, and the recipient leaves.
    static func revokeShare(_ id: String) throws(VaultError) -> [String] {
        ["env", "revoke", "--json", "--yes", "--", try reference(id)]
    }

    static func previews(projectID: String) throws(VaultError) -> [String] {
        ["env", "list", "--json", "--project=\(try reference(projectID))"]
    }

    static func createPreview(_ draft: PreviewDraft) throws(VaultError) -> [String] {
        if let problem = PreviewRules.nameProblem(draft.name) { throw .invalidInput(problem.message) }
        let place = draft.place
        guard VaultLink.accepts(environmentNamed: place.environment) else {
            throw .invalidInput("A preview takes its secrets from an environment named dev, development or local.")
        }
        guard !draft.keys.isEmpty else { throw .invalidInput("Choose a secret.") }
        guard draft.keys.count <= PreviewRules.maxKeys else {
            throw .invalidInput("A preview holds at most \(PreviewRules.maxKeys) secrets.")
        }
        // The CLI splits the list at commas, and no name that a preview can hold has one.
        guard PreviewRules.selection(from: draft.keys).count == draft.keys.count else {
            throw .invalidInput("A preview can’t hold these secrets together.")
        }
        var arguments = [
            "env", "create", "--json", "--project=\(try reference(place.projectID))", "--from=\(place.environment)",
            "--keys=\(draft.keys.joined(separator: ","))", "--expires=\(draft.lifetime.rawValue)",
        ]
        if let folder = place.folder { arguments.append("--folder=\(try existingName(folder, "folder"))") }
        return arguments + ["--", draft.name]
    }

    static func deletePreview(named name: String, projectID: String) throws(VaultError) -> [String] {
        guard PreviewRules.isName(name) else { throw .invalidInput(PreviewRules.NameProblem.form.message) }
        return ["env", "delete", "--json", "--project=\(try reference(projectID))", "--", name]
    }

    static func waitingMembers(organizationID: String) throws(VaultError) -> [String] {
        ["org", "waiting", "--json", "--org=\(try reference(organizationID))"]
    }

    static let pendingRotations = ["org", "rotations", "--json"]

    /// Without an email the CLI gives the key to everybody who waits, so one is always sent. Only a CLI
    /// that asks for no consent needs `--yes`.
    static func giveAccess(to email: String, projectID: String, organizationID: String,
                           mode: ConsentMode = .plain) throws(VaultError) -> [String] {
        ["org", "approve", "--json"] + mode.options + (mode == .plain ? ["--yes"] : [])
            + ["--org=\(try reference(organizationID))", "--project=\(try reference(projectID))", "--", try self.email(email)]
    }

    static func rotateKey(projectID: String) throws(VaultError) -> [String] {
        ["org", "rotate", "--json", "--yes", "--", try reference(projectID)]
    }

    // MARK: Access

    static func accessList(projectID: String) throws(VaultError) -> [String] {
        ["access", "list", "--json", "--project=\(try reference(projectID))"]
    }

    /// Only removing protection has another `mode` than the plain one.
    static func setProtection(_ isProtected: Bool, of address: EnvironmentAddress,
                              mode: ConsentMode = .plain) throws(VaultError) -> [String] {
        ["access", isProtected ? "protect" : "unprotect", "--json"] + mode.options + (try location(address))
    }

    static func requestAccess(to address: SecretAddress, allKeys: Bool, duration: AccessDuration,
                              reason: String) throws(VaultError) -> [String] {
        let reason = try self.reason(reason)
        return ["access", "request", "--json"] + (try location(address)) + [try keys(address, all: allKeys)]
            + ["--duration=\(duration.rawValue)"] + (reason.isEmpty ? [] : ["--reason=\(reason)"])
    }

    static func overrideProtection(of address: SecretAddress, allKeys: Bool, duration: AccessDuration,
                                   reason: String, mode: ConsentMode = .plain) throws(VaultError) -> [String] {
        guard AccessDuration.forOverride.contains(duration) else {
            throw .invalidInput("An override can last 4 hours at most.")
        }
        let reason = try self.reason(reason)
        guard !reason.isEmpty else { throw .invalidInput("Enter a reason.") }
        return ["access", "override", "--json"] + mode.options + (try location(address)) + [try keys(address, all: allKeys)]
            + ["--duration=\(duration.rawValue)", "--reason=\(reason)"]
    }

    static func reviewAccess(_ id: String, duration: AccessDuration?) throws(VaultError) -> [String] {
        ["access", "approve", "--json", "--review"] + time(duration) + ["--", try reference(id)]
    }

    /// Reads the ticket from stdin.
    static func approveAccess(_ id: String, duration: AccessDuration?) throws(VaultError) -> [String] {
        ["access", "approve", "--json", "--desktop", "--stdin"] + time(duration) + ["--", try reference(id)]
    }

    static func denyAccess(_ id: String) throws(VaultError) -> [String] {
        ["access", "deny", "--json", "--", try reference(id)]
    }

    static func revokeAccess(_ id: String) throws(VaultError) -> [String] {
        ["access", "revoke", "--json", "--", try reference(id)]
    }

    // MARK: Service accounts

    static func serviceAccounts(projectID: String) throws(VaultError) -> [String] {
        ["service-account", "list", "--json", "--project=\(try reference(projectID))"]
    }

    /// Takes a validated account.
    static func createServiceAccount(_ new: NewServiceAccount, projectID: String) throws(VaultError) -> [String] {
        let origin: [String] = switch new.origin {
        case .anywhere: []
        case .gitHub(let repository, let branch): ["--github=\(repository)"] + (branch.map { ["--branch=\($0)"] } ?? [])
        case .gitLab(let project, let branch): ["--gitlab=\(project)"] + (branch.map { ["--branch=\($0)"] } ?? [])
        }
        return ["service-account", "create", "--json", "--name=\(new.name)", "--project=\(try reference(projectID))"]
            + (new.expiresInDays.map { ["--expires-in=\($0)"] } ?? []) + origin
    }

    static func revokeServiceAccount(_ id: String, projectID: String) throws(VaultError) -> [String] {
        ["service-account", "revoke", "--json", "--project=\(try reference(projectID))", "--id=\(try reference(id))"]
    }

    // MARK: Parts

    private static func time(_ duration: AccessDuration?) -> [String] {
        duration.map { ["--duration=\($0.rawValue)"] } ?? []
    }

    /// As it is sent.
    static func email(_ email: String) throws(VaultError) -> String {
        guard email.contains(where: { !$0.isWhitespace }) else { throw .invalidInput("Enter an email address.") }
        let email = try newName(email)
        guard email.contains("@") else { throw .invalidInput("Enter an email address.") }
        return email
    }

    private static func givable(_ role: CollaboratorRole) throws(VaultError) -> String {
        guard role != .admin else { throw .invalidInput("Only the organization can make somebody an admin.") }
        return role.rawValue
    }

    /// The CLI splits `--keys` at commas, so a key with one would ask for other secrets.
    private static func keys(_ address: SecretAddress, all: Bool) throws(VaultError) -> String {
        guard !all else { return "--all" }
        guard SecretKeyRule.violation(of: address.key) == nil else {
            throw .invalidInput("This secret’s name can’t be asked for alone. Ask for all secrets instead.")
        }
        return "--keys=\(address.key)"
    }

    /// Trimmed, and empty when there is none.
    static func reason(_ text: String) throws(VaultError) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // The CLI counts UTF-16 units.
        let length = trimmed.utf16.count, maxLength = AccessAsk.maxReasonLength
        guard length <= maxLength else {
            throw .invalidInput("A reason can have up to \(maxLength) characters. This one has \(length).")
        }
        guard !trimmed.unicodeScalars.contains(where: VaultListDecoder.isUnsafeScalar) else {
            throw .invalidInput("A reason can't contain line breaks or control characters.")
        }
        return trimmed
    }

    private static func location(_ address: EnvironmentAddress) throws(VaultError) -> [String] {
        ["--project=\(try reference(address.projectID))",
         "--environment=\(try existingName(address.environment, "environment"))"]
    }

    private static func location(_ address: SecretAddress) throws(VaultError) -> [String] {
        try location(PlaceAddress(projectID: address.projectID, environment: address.environment, folder: address.folder))
    }

    private static func location(_ place: PlaceAddress) throws(VaultError) -> [String] {
        let environment = try location(EnvironmentAddress(projectID: place.projectID, environment: place.environment))
        guard let folder = place.folder else { return environment }
        // The CLI reads an empty folder as the root, so an empty name must not get this far.
        return environment + ["--folder=\(try existingName(folder, "folder"))"]
    }

    private static func location(_ place: EnvironmentPlace) throws(VaultError) -> [String] {
        // The CLI reads an empty folder as none, and `reference` refuses it.
        ["--project=\(try reference(place.projectID))", "--environment=\(try reference(place.environmentID))"]
            + (try place.folderID.map { id throws(VaultError) in ["--folder=\(try reference(id))"] } ?? [])
    }

    private static func placement(_ organization: OrganizationPlacement?) throws(VaultError) -> [String] {
        guard let organization else { return [] }
        return ["--org=\(try reference(organization.organizationID))"]
            + (organization.access.map { ["--access=\($0.rawValue)"] } ?? [])
    }

    static func reference(_ id: String) throws(VaultError) -> String {
        guard VaultListDecoder.isReference(id) else { throw .invalidInput("That isn't a valid reference.") }
        return id
    }

    private static func versionNumber(_ version: Int) throws(VaultError) -> Int {
        guard version > 0 else { throw .invalidInput("That isn't a valid version.") }
        return version
    }

    static func existingName(_ name: String, _ kind: String) throws(VaultError) -> String {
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

    static func newName(_ name: String) throws(VaultError) -> String {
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
