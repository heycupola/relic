import Foundation

public enum SecretWriteResult: String, Sendable {
    case created
    case updated
}

public struct SecretRestoreResult: Equatable, Sendable {
    /// False when that version is already the current value.
    public let changed: Bool
    public let wasDeleted: Bool

    public init(changed: Bool, wasDeleted: Bool) {
        self.changed = changed
        self.wasDeleted = wasDeleted
    }
}

/// Projects, environments, folders and secrets. Every method throws `VaultError`.
public protocol ProjectClient: Sendable {
    func account() async throws -> Account
    func listOrganizations() async throws -> [Organization]
    func listProjects() async throws -> ProjectTree
    /// The projects of the person's organizations that nobody has given them the key for yet. A hint: only the
    /// first 16 organizations are asked, and all of it has one short time limit.
    func waitingProjects() async throws -> [WaitingProject]
    func loadProject(_ id: String) async throws -> Project
    func listSecrets(in environment: EnvironmentAddress) async throws -> SecretList
    func rotationReport(forProject id: String) async throws -> RotationReport
    /// Returns plaintext. Authenticate the person first. The project's activity log records the read
    /// when the CLI can do that. The same is true of `value(ofVersion:of:)`.
    func secretValue(_ secret: SecretAddress) async throws -> RevealedSecret
    func history(of secret: SecretAddress) async throws -> SecretHistory
    /// Returns the plaintext of one version. Authenticate the person first.
    func value(ofVersion version: Int, of secret: SecretAddress) async throws -> SecretValue

    /// With `replacing` false this throws `.replacementNotConfirmed` for a secret that exists. An older
    /// CLI can't refuse to replace, so check the list first.
    /// Without a scope an existing secret keeps its own and a new one is shared. Without a type, and with
    /// `.string`, the CLI chooses: text for a new secret, and the old type while the value fits it.
    /// Throws `.unsupportedCLI` when the CLI can't set the type.
    func setSecret(_ secret: SecretAddress, to value: SecretValue, scope: SecretScope?, type: SecretValueType?,
                   replacing: Bool) async throws -> SecretWriteResult
    /// Changes the scope and leaves the value as it is. Returns false when the secret had that scope.
    func setScope(_ scope: SecretScope, of secret: SecretAddress) async throws -> Bool
    func deleteSecret(_ secret: SecretAddress) async throws
    func restoreSecret(_ secret: SecretAddress, toVersion version: Int) async throws -> SecretRestoreResult
    /// Nil clears the policy.
    func setRotationPolicy(_ target: RotationTarget, everyDays days: Int?) async throws

    /// What importing a `.env` or JSON file would do. Changes nothing. `path` is absolute, and only the CLI reads
    /// the file. Throws `.invalidInput` for a file with too many entries.
    func importPlan(of path: String, into place: EnvironmentPlace) async throws -> ImportPlan
    /// Adds the file's secrets. `existing` is nil when the plan had no conflicts: this then throws
    /// `.reviewChanged` and writes nothing when there is one by now. After another failure a part can be in.
    func importSecrets(from path: String, into place: EnvironmentPlace, existing: ExistingSecrets?) async throws -> ImportResult
    /// Writes every value of a place to a file in plain text, which only the person's account can read, and
    /// replaces a file that exists. Authenticate the person first. `locations` is how many places the CLI
    /// reads, the root and each folder, for the time limit.
    func exportSecrets(of place: EnvironmentPlace, as format: ExportFormat, to path: String,
                       locations: Int) async throws -> ExportReport

    /// How a place differs from an earlier time. Names and version numbers only. Throws `.invalidInput` for a
    /// time that isn't in the past.
    func timeline(of place: PlaceAddress, at: Date) async throws -> TimelineComparison
    /// Brings rows of a comparison back as they were at its time, all of them or none. Throws `.reviewChanged`
    /// when the CLI finds one that can't be restored any more.
    func restoreTimeline(_ rows: [TimelineRow], of place: PlaceAddress, at: Date) async throws

    /// The three `create` methods return the new object's ID.
    func createEnvironment(named name: String, inProject projectID: String) async throws -> String
    func renameEnvironment(_ id: String, inProject projectID: String, to name: String) async throws
    func deleteEnvironment(_ id: String, inProject projectID: String) async throws
    func createFolder(named name: String, inEnvironment environmentID: String, project projectID: String) async throws -> String
    func renameFolder(_ id: String, inEnvironment environmentID: String, project projectID: String, to name: String) async throws
    func deleteFolder(_ id: String, inEnvironment environmentID: String, project projectID: String) async throws

    /// Throws `.paymentConfirmationNeeded` when it costs money and `priceConfirmed` is false.
    func createProject(named name: String, in organization: OrganizationPlacement?, priceConfirmed: Bool) async throws -> String
    func renameProject(_ id: String, to name: String) async throws
    func archiveProject(_ id: String) async throws
    /// Throws `.paymentConfirmationNeeded` when it costs money and `priceConfirmed` is false.
    func unarchiveProject(_ id: String, priceConfirmed: Bool) async throws
    /// There is no way back.
    func moveProject(_ id: String, to organization: OrganizationPlacement) async throws
    func setOrganizationAccess(_ access: OrganizationAccess, ofProject id: String) async throws

    /// Nil asks for the account alone.
    func limits(forProject id: String?) async throws -> PlanLimits
    func collaborators(ofProject id: String) async throws -> CollaboratorList
    /// The emails whose accounts may find this one.
    func allowedEmails() async throws -> AllowedEmailList
    /// Hands out no key and no value.
    func allowEmail(_ email: String) async throws -> AllowedEmailAnswer
    func disallowEmail(_ email: String) async throws
    /// The environment shares of the account in both directions, and the fingerprint of its own key.
    func environmentShares() async throws -> EnvironmentShareList
    /// What a share would hand over, and to whom. Changes nothing. `id` is the environment's. Throws
    /// `.unsupportedCLI` on a CLI that shares only in Terminal, as `reviewShareRefresh` does.
    func reviewEnvironmentShare(of environment: EnvironmentAddress, id: String,
                                with email: String) async throws -> ConsentAction.EnvironmentShare
    func reviewShareRefresh(_ id: String) async throws -> ConsentAction.EnvironmentShare
    /// Shares exactly what the review says. Authenticate the person first, and pass the email of the review.
    func shareEnvironment(with email: String, reviewed: ConsentAction.EnvironmentShare) async throws
    /// Publishes the current values, as the review says. Authenticate the person first.
    func refreshShare(reviewed: ConsentAction.EnvironmentShare) async throws
    /// Ends a sent share, or leaves a received one.
    func revokeShare(_ id: String) async throws
    /// The person's own active previews in a project. Only its owner has any.
    func previews(ofProject id: String) async throws -> PreviewList
    /// Throws `.invalidInput` with the CLI's sentence for what only the server can refuse. Hands out no value.
    func createPreview(_ draft: PreviewDraft) async throws
    func deletePreview(named name: String, inProject id: String) async throws
    /// Of all projects of the organization.
    func waitingMembers(ofOrganization id: String) async throws -> [WaitingMember]
    /// Of all projects that the person may rotate.
    func pendingRotations() async throws -> [PendingRotation]
    // Four commands need the person's consent on a newer CLI. Each has a review, which changes nothing and
    // refuses what the command refuses. It returns nil when this CLI runs the command without a consent.
    // `reviewed` is what the review returned. Authenticate the person before the command in both cases.

    func reviewCollaborator(_ email: String, role: CollaboratorRole?, inProject id: String) async throws -> ConsentAction.MemberAdd?
    /// Gives the person the project key. `role` is for an organization's project only. Throws
    /// `.paymentConfirmationNeeded` when it costs money and `priceConfirmed` is false.
    func addCollaborator(_ email: String, role: CollaboratorRole?, toProject id: String, priceConfirmed: Bool,
                         reviewed: ConsentAction.MemberAdd?) async throws
    func setRole(_ role: CollaboratorRole, ofCollaborator shareID: String, inProject id: String) async throws
    /// Replaces the project key, which can take minutes. Returns whether the key was rotated.
    func removeCollaborator(_ shareID: String, fromProject id: String) async throws -> Bool
    func reviewGiveAccess(to email: String, inProject id: String,
                          ofOrganization organizationID: String) async throws -> ConsentAction.OrgApprove?
    /// Gives a waiting member the project key.
    func giveAccess(to email: String, inProject id: String, ofOrganization organizationID: String,
                    reviewed: ConsentAction.OrgApprove?) async throws
    func rotateKey(ofProject id: String) async throws

    func accessList(ofProject id: String) async throws -> AccessList
    func requestAccess(to secret: SecretAddress, allKeys: Bool, for duration: AccessDuration, reason: String) async throws -> AccessRequest
    /// The IDs are the ones of the secret's environment and folder. No folder ID for the root.
    func reviewOverride(of secret: SecretAddress, environmentID: String, folderID: String?, allKeys: Bool,
                        for duration: AccessDuration, reason: String) async throws -> ConsentAction.AccessOverride?
    /// Every call makes another override and emails every owner, so it is never tried again.
    func overrideProtection(of secret: SecretAddress, allKeys: Bool, for duration: AccessDuration, reason: String,
                            reviewed: ConsentAction.AccessOverride?) async throws -> AccessRequest
    /// What approving a request gives, to whom and for how long. Changes nothing. Nil keeps the time that
    /// was asked for. Throws `.unsupportedCLI` when the CLI can't be asked from here.
    func reviewAccess(_ id: String, for duration: AccessDuration?) async throws -> ConsentAction.AccessApprove
    /// Approves exactly what the review says, and returns when the access ends. Authenticate the person
    /// first, and pass the duration of the review. Throws `.reviewChanged` when the request isn't the same any more.
    func approveAccess(_ review: ConsentAction.AccessApprove, for duration: AccessDuration?) async throws -> Date
    func denyAccess(_ id: String) async throws
    /// Withdraws or ends the person's own request, and takes a grant from somebody else.
    func revokeAccess(_ id: String) async throws
    /// What removing protection changes. `id` is the environment's.
    func reviewUnprotection(of environment: EnvironmentAddress, id: String) async throws -> ConsentAction.AccessUnprotect?
    /// Only removing protection has a review and needs the person.
    func setProtection(_ isProtected: Bool, of environment: EnvironmentAddress,
                       reviewed: ConsentAction.AccessUnprotect?) async throws

    func serviceAccounts(ofProject id: String) async throws -> ServiceAccountList
    /// Returns the only copy of the token. Authenticate the person first.
    func createServiceAccount(_ new: NewServiceAccount, inProject id: String) async throws -> CreatedServiceAccount
    func revokeServiceAccount(_ id: String, inProject projectID: String) async throws
}

/// Remembers which optional flags a trusted executable rejected, so it is asked once and not on every
/// load. Kept in memory and by file hash: an updated CLI is asked again.
public final class CLIOptionSupport: @unchecked Sendable {
    public static let shared = CLIOptionSupport()

    private let lock = NSLock()
    private var rejected: Set<String> = []

    public init() {}

    func mayAccept(_ option: String, _ executable: ValidatedExecutable) -> Bool {
        lock.withLock { !rejected.contains(executable.sha256 + option) }
    }

    func reject(_ option: String, _ executable: ValidatedExecutable) {
        lock.withLock { _ = rejected.insert(executable.sha256 + option) }
    }
}

extension RelicCLIClient: ProjectClient {
    // MARK: Reading

    public func account() async throws -> Account {
        let output = try Self.successfulOutput(try await askWhoami())
        return try decoded { try AccountDecoder.decode(output) }
    }

    public func listOrganizations() async throws -> [Organization] {
        try await organizations(timeout: limits.timeout(requests: 1))
    }

    private func organizations(timeout: TimeInterval) async throws -> [Organization] {
        let output = try await read(ProjectArguments.organizations, timeout: timeout,
                                    outputLimit: OrganizationListDecoder.maxBytes)
        return try decoded { try OrganizationListDecoder.decode(output) }
    }

    public func listProjects() async throws -> ProjectTree {
        let output = try await read(ProjectArguments.projects(), timeout: limits.projectsTimeout,
                                    outputLimit: limits.projectsOutputLimit)
        return try decoded { try ProjectTreeDecoder.decode(output, maxBytes: limits.projectsOutputLimit) }
    }

    public func waitingProjects() async throws -> [WaitingProject] {
        // One time limit for all of the commands: the sidebar waits for their answer.
        let end = ProcessInfo.processInfo.systemUptime + limits.waitingProjectsTimeout
        let organizations = try await organizations(timeout: waitingTimeout(requests: 1, until: end))
        return try await withThrowingTaskGroup(of: [WaitingProject].self) { group in
            var waiting: [WaitingProject] = []
            for (index, organization) in organizations.prefix(Self.maxAskedOrganizations).enumerated() {
                if index >= Self.maxAskedAtOnce { waiting += try await group.next() ?? [] }
                group.addTask {
                    // The app can have locked since the last command.
                    try Task.checkCancellation()
                    return try await waitingProjects(ofOrganization: organization.id, until: end)
                }
            }
            for try await found in group { waiting += found }
            return waiting
        }
    }

    private static let maxAskedOrganizations = 16
    private static let maxAskedAtOnce = 4

    /// What is left of the lookup's time, and no more than the command's own.
    private func waitingTimeout(requests: Int, until end: TimeInterval) throws(VaultError) -> TimeInterval {
        let left = end - ProcessInfo.processInfo.systemUptime
        guard left > 0 else { throw .timedOut }
        return min(limits.timeout(requests: requests), left)
    }

    private func waitingProjects(ofOrganization id: String, until end: TimeInterval) async throws -> [WaitingProject] {
        let result = try await execute(
            arguments: ProjectArguments.organizationProjects(id), input: nil,
            timeout: waitingTimeout(requests: 2, until: end), outputLimit: WaitingProjectDecoder.maxBytes)
        if result.status != 0, let error = Self.jsonError(result.stdout), Self.saysNotAMember(error, of: id) {
            return []
        }
        let output = try Self.successfulOutput(result)
        return try decoded { try WaitingProjectDecoder.decode(output, expecting: id) }
    }

    /// The person left the organization after the list was made. Only the sentence tells it from the other uses
    /// of the code.
    private static func saysNotAMember(_ error: ErrorBody, of id: String) -> Bool {
        error.code == "invalid_option" && (error.message.hasPrefix("Organization \"\(id)\" not found.")
            || error.message.hasPrefix("You're not a member of any organization."))
    }

    public func loadProject(_ id: String) async throws -> Project {
        let output = try await read(ProjectArguments.projects(id: id), timeout: limits.timeout(requests: 3),
                                    outputLimit: limits.projectsOutputLimit)
        let tree = try decoded { try ProjectTreeDecoder.decode(output, maxBytes: limits.projectsOutputLimit) }
        guard let project = tree.projects.first, project.id == id else { throw VaultError.invalidOutput }
        return project
    }

    public func listSecrets(in environment: EnvironmentAddress) async throws -> SecretList {
        let outputLimit = limits.secretsOutputLimit
        let result = try await execute(
            preferring: [ProjectArguments.detailsOption], timeout: limits.timeout(requests: 2), outputLimit: outputLimit
        ) { options throws(VaultError) in
            try ProjectArguments.secrets(in: environment, details: options.contains(ProjectArguments.detailsOption))
        }
        let output = try Self.successfulOutput(result)
        return try decoded { try SecretListDecoder.decode(output, expecting: environment, maxBytes: outputLimit) }
    }

    public func rotationReport(forProject id: String) async throws -> RotationReport {
        let output = try await read(ProjectArguments.rotationStatus(projectID: id), timeout: limits.timeout(requests: 1),
                                    outputLimit: limits.rotationOutputLimit)
        return try decoded {
            try RotationReportDecoder.decode(output, expecting: id, maxBytes: limits.rotationOutputLimit)
        }
    }

    public func secretValue(_ secret: SecretAddress) async throws -> RevealedSecret {
        var result = try await execute(
            preferring: [ProjectArguments.auditOption], timeout: limits.timeout(requests: 5),
            outputLimit: limits.valueOutputLimit
        ) { options throws(VaultError) in
            try ProjectArguments.secretValue(secret, audited: options.contains(ProjectArguments.auditOption))
        }
        // Also when the command failed. The output gets no second name here: with two, the overwrite
        // would be made on a copy.
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        try Self.requireSuccess(result)
        return try decoded {
            try RevealedSecretDecoder.decode(result.stdout, expecting: secret, maxBytes: limits.valueOutputLimit)
        }
    }

    public func history(of secret: SecretAddress) async throws -> SecretHistory {
        let output = try await read(ProjectArguments.history(secret), timeout: limits.timeout(requests: 1),
                                    outputLimit: limits.historyOutputLimit)
        return try decoded {
            try SecretHistoryDecoder.decode(output, expecting: secret, maxBytes: limits.historyOutputLimit)
        }
    }

    public func value(ofVersion version: Int, of secret: SecretAddress) async throws -> SecretValue {
        let outputLimit = limits.historyValuesOutputLimit
        var result = try await execute(
            preferring: [ProjectArguments.versionOption, ProjectArguments.auditOption],
            timeout: limits.timeout(requests: 3), outputLimit: outputLimit
        ) { options throws(VaultError) in
            try ProjectArguments.versionValue(secret, version: version,
                                              only: options.contains(ProjectArguments.versionOption),
                                              audited: options.contains(ProjectArguments.auditOption))
        }
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        try Self.requireSuccess(result)
        let value = try decoded {
            try SecretHistoryDecoder.decodeValue(ofVersion: version, in: result.stdout, expecting: secret,
                                                 maxBytes: outputLimit)
        }
        guard let value else {
            throw VaultError.notFound(.version, detail: "Version \(version) is no longer in the history. Reload to see what changed.")
        }
        return value
    }

    // MARK: Secrets

    public func setSecret(_ secret: SecretAddress, to value: SecretValue, scope: SecretScope?, type: SecretValueType?,
                          replacing: Bool) async throws -> SecretWriteResult {
        var payload = try value.stdinPayload()
        defer { payload.resetBytes(in: 0..<payload.count) }
        let timeout = limits.timeout(requests: 6)
        let report: ChangeReport
        do {
            report = try await self.report(redacting: [value.reveal()]) {
                if replacing {
                    return try await execute(
                        arguments: try ProjectArguments.setSecret(secret, scope: scope, type: type, createOnly: false), input: payload,
                        timeout: timeout, outputLimit: limits.changeOutputLimit)
                }
                return try await execute(
                    preferring: [ProjectArguments.createOnlyOption], input: payload, timeout: timeout,
                    outputLimit: limits.changeOutputLimit
                ) { options throws(VaultError) in
                    try ProjectArguments.setSecret(secret, scope: scope, type: type,
                                                   createOnly: options.contains(ProjectArguments.createOnlyOption))
                }
            }
        } catch VaultError.replacementNotConfirmed(let detail) {
            // Someone added the key while this command ran. The person already agreed to replace it, so
            // there is nothing left to ask.
            if replacing { throw VaultError.commandFailed(status: 1, detail: detail) }
            throw VaultError.secretExists(ListedName(secret.key))
        }
        guard let status = report.status.flatMap(SecretWriteResult.init), report.describes(secret),
              type == nil || type == .string || report.valueType == type?.rawValue
        else {
            throw VaultError.outcomeUnknown
        }
        return status
    }

    public func setScope(_ scope: SecretScope, of secret: SecretAddress) async throws -> Bool {
        let report = try await change(ProjectArguments.setScope(scope, of: secret), requests: 3)
        guard let status = report.status, ["updated", "unchanged"].contains(status), report.describes(secret),
              report.scope == scope.rawValue
        else { throw VaultError.outcomeUnknown }
        return status == "updated"
    }

    public func deleteSecret(_ secret: SecretAddress) async throws {
        let report = try await change(ProjectArguments.deleteSecret(secret), requests: 3)
        guard report.status == "deleted", report.describes(secret) else { throw VaultError.outcomeUnknown }
    }

    public func restoreSecret(_ secret: SecretAddress, toVersion version: Int) async throws -> SecretRestoreResult {
        let report = try await change(ProjectArguments.restoreSecret(secret, version: version), requests: 2)
        guard let status = report.status, ["restored", "unchanged"].contains(status), report.describes(secret),
              report.version == Double(version), let wasDeleted = report.wasDeleted
        else { throw VaultError.outcomeUnknown }
        return SecretRestoreResult(changed: status == "restored", wasDeleted: wasDeleted)
    }

    public func setRotationPolicy(_ target: RotationTarget, everyDays days: Int?) async throws {
        let report = try await change(ProjectArguments.rotationPolicy(target, everyDays: days), requests: 3)
        let isTarget = switch target {
        case .secret(let address): report.describes(address)
        case .environment(let address): report.describes(address) && report.key == nil
        }
        guard isTarget, report.rotateEveryDays == days.map(Double.init) else { throw VaultError.outcomeUnknown }
    }

    // MARK: Environments and folders

    public func createEnvironment(named name: String, inProject projectID: String) async throws -> String {
        let report = try await change(ProjectArguments.createEnvironment(named: name, projectID: projectID), requests: 1)
        guard report.projectId == projectID else { throw VaultError.outcomeUnknown }
        return try report.newID()
    }

    public func renameEnvironment(_ id: String, inProject projectID: String, to name: String) async throws {
        let report = try await change(
            ProjectArguments.renameEnvironment(id, projectID: projectID, to: name), requests: 2)
        guard report.id == id else { throw VaultError.outcomeUnknown }
    }

    public func deleteEnvironment(_ id: String, inProject projectID: String) async throws {
        let report = try await change(ProjectArguments.deleteEnvironment(id, projectID: projectID), requests: 2)
        guard report.id == id, report.deleted == true else { throw VaultError.outcomeUnknown }
    }

    public func createFolder(named name: String, inEnvironment environmentID: String,
                             project projectID: String) async throws -> String {
        let report = try await change(
            ProjectArguments.createFolder(named: name, environmentID: environmentID, projectID: projectID), requests: 2)
        guard report.environmentId == environmentID else { throw VaultError.outcomeUnknown }
        return try report.newID()
    }

    public func renameFolder(_ id: String, inEnvironment environmentID: String, project projectID: String,
                             to name: String) async throws {
        let report = try await change(
            ProjectArguments.renameFolder(id, environmentID: environmentID, projectID: projectID, to: name), requests: 3)
        guard report.id == id else { throw VaultError.outcomeUnknown }
    }

    public func deleteFolder(_ id: String, inEnvironment environmentID: String, project projectID: String) async throws {
        let report = try await change(
            ProjectArguments.deleteFolder(id, environmentID: environmentID, projectID: projectID), requests: 3)
        guard report.id == id, report.deleted == true else { throw VaultError.outcomeUnknown }
    }

    // MARK: Projects

    public func createProject(named name: String, in organization: OrganizationPlacement?,
                              priceConfirmed: Bool) async throws -> String {
        let report = try await change(
            ProjectArguments.createProject(named: name, in: organization, priceConfirmed: priceConfirmed), requests: 3)
        return try report.newID()
    }

    public func renameProject(_ id: String, to name: String) async throws {
        let report = try await change(ProjectArguments.renameProject(id, to: name), requests: 3)
        guard report.id == id else { throw VaultError.outcomeUnknown }
    }

    public func archiveProject(_ id: String) async throws {
        let report = try await change(ProjectArguments.archiveProject(id), requests: 3)
        guard report.id == id, report.isArchived == true else { throw VaultError.outcomeUnknown }
    }

    public func unarchiveProject(_ id: String, priceConfirmed: Bool) async throws {
        let report = try await change(ProjectArguments.unarchiveProject(id, priceConfirmed: priceConfirmed), requests: 3)
        guard report.id == id, report.isArchived == false else { throw VaultError.outcomeUnknown }
    }

    public func moveProject(_ id: String, to organization: OrganizationPlacement) async throws {
        let report = try await change(ProjectArguments.moveProject(id, to: organization), requests: 4)
        guard report.id == id, report.organizationId == organization.organizationID else {
            throw VaultError.outcomeUnknown
        }
    }

    public func setOrganizationAccess(_ access: OrganizationAccess, ofProject id: String) async throws {
        let report = try await change(ProjectArguments.setOrganizationAccess(access, ofProject: id), requests: 3)
        guard report.id == id, report.organizationAccess == access.rawValue else { throw VaultError.outcomeUnknown }
    }

    // MARK: People

    public func limits(forProject id: String?) async throws -> PlanLimits {
        let output = try await read(ProjectArguments.limits(projectID: id), timeout: limits.timeout(requests: 4),
                                    outputLimit: PlanLimitsDecoder.maxBytes)
        return try decoded { try PlanLimitsDecoder.decode(output) }
    }

    public func collaborators(ofProject id: String) async throws -> CollaboratorList {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.collaborators(projectID: id), timeout: limits.timeout(requests: 1),
                                    outputLimit: maxBytes)
        return try decoded { try CollaboratorListDecoder.decode(output, expecting: id, maxBytes: maxBytes) }
    }

    public func waitingMembers(ofOrganization id: String) async throws -> [WaitingMember] {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.waitingMembers(organizationID: id),
                                    timeout: limits.timeout(requests: 2), outputLimit: maxBytes)
        return try decoded { try WaitingMemberDecoder.decode(output, expecting: id, maxBytes: maxBytes) }
    }

    public func pendingRotations() async throws -> [PendingRotation] {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.pendingRotations, timeout: limits.timeout(requests: 1),
                                    outputLimit: maxBytes)
        return try decoded { try PendingRotationDecoder.decode(output, maxBytes: maxBytes) }
    }

    public func addCollaborator(_ email: String, role: CollaboratorRole?, toProject id: String, priceConfirmed: Bool,
                                reviewed action: ConsentAction.MemberAdd? = nil) async throws {
        let arguments = try ProjectArguments.addCollaborator(
            email, role: role, projectID: id, priceConfirmed: priceConfirmed, mode: action == nil ? .plain : .desktop)
        let report = try changeReport(try await change(
            arguments, for: action.map(ConsentAction.memberAdd), requests: 6, formCodes: Self.memberFormCodes))
        guard report.status == "added", report.projectId == id, let added = report.email,
              Self.isSameEmail(added, email)
        else { throw VaultError.outcomeUnknown }
    }

    public func setRole(_ role: CollaboratorRole, ofCollaborator shareID: String, inProject id: String) async throws {
        let report = try await looking(for: .collaborator) {
            try await change(ProjectArguments.setRole(role, share: shareID, projectID: id), requests: 2)
        }
        guard report.status == "updated", report.member?.id == shareID, report.member?.role == role.rawValue
        else { throw VaultError.outcomeUnknown }
    }

    public func removeCollaborator(_ shareID: String, fromProject id: String) async throws -> Bool {
        let report = try await looking(for: .collaborator) {
            try await change(ProjectArguments.removeCollaborator(shareID, projectID: id), timeout: limits.keyRotationTimeout)
        }
        guard report.status == "removed", report.member?.id == shareID, let rotated = report.rotated
        else { throw VaultError.outcomeUnknown }
        return rotated
    }

    public func giveAccess(to email: String, inProject id: String, ofOrganization organizationID: String,
                           reviewed action: ConsentAction.OrgApprove? = nil) async throws {
        let arguments = try ProjectArguments.giveAccess(to: email, projectID: id, organizationID: organizationID,
                                                        mode: action == nil ? .plain : .desktop)
        let report = try changeReport(try await change(
            arguments, for: action.map(ConsentAction.orgApprove), requests: 4, formCodes: [], naming: Self.waitingRefusal))
        // A project that matches nothing is a success without projects.
        guard report.status == "approved", let project = report.projects?.first(where: { $0.id == id }),
              project.members.contains(where: { Self.isSameEmail($0, email) })
        else { throw VaultError.outcomeUnknown }
    }

    /// The refusal of `org approve` for a member who can't get the key. Only the sentence's start tells it from
    /// the other uses of the code. With another sentence it is shown as the CLI wrote it.
    static func waitingRefusal(_ error: ErrorBody) -> VaultError? {
        error.code == "invalid_option" && error.message.hasPrefix("Not ready to approve")
            ? .notFound(.waitingMember, detail: nil) : nil
    }

    public func allowedEmails() async throws -> AllowedEmailList {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.allowedEmails, timeout: limits.timeout(requests: 1), outputLimit: maxBytes)
        return try decoded { try AllowedEmailDecoder.decode(output, maxBytes: maxBytes) }
    }

    public func allowEmail(_ email: String) async throws -> AllowedEmailAnswer {
        let arguments = try ProjectArguments.allowEmail(email), sent = try ProjectArguments.email(email)
        let report = try await report(formCodes: Self.formCodes.union(["limit_reached"])) {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 1),
                              outputLimit: limits.changeOutputLimit)
        }
        guard report.status == "allowed", let allowed = report.email, Self.isSameText(allowed, sent.lowercased()),
              let hasKeys = report.hasKeys
        else { throw VaultError.outcomeUnknown }
        return AllowedEmailAnswer(email: allowed, hasKeys: hasKeys)
    }

    public func disallowEmail(_ email: String) async throws {
        let arguments = try ProjectArguments.disallowEmail(email), sent = try ProjectArguments.email(email)
        let report = try await looking(for: .allowedEmail) { try await change(arguments, requests: 1) }
        guard report.status == "removed", Self.isSameText(report.email, sent.lowercased())
        else { throw VaultError.outcomeUnknown }
    }

    public func rotateKey(ofProject id: String) async throws {
        let report = try await change(ProjectArguments.rotateKey(projectID: id), timeout: limits.keyRotationTimeout)
        guard report.status == "rotated", report.project?.id == id else { throw VaultError.outcomeUnknown }
    }

    private static func isSameEmail(_ left: String, _ right: String) -> Bool {
        left.lowercased() == right.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    // MARK: Access

    public func accessList(ofProject id: String) async throws -> AccessList {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.accessList(projectID: id), timeout: limits.timeout(requests: 2),
                                    outputLimit: maxBytes)
        return try decoded { try AccessDecoder.decode(output, expecting: id, maxBytes: maxBytes) }
    }

    public func requestAccess(to secret: SecretAddress, allKeys: Bool, for duration: AccessDuration,
                              reason: String) async throws -> AccessRequest {
        let arguments = try ProjectArguments.requestAccess(to: secret, allKeys: allKeys, duration: duration, reason: reason)
        let request = try await ownRequest(arguments, for: nil, to: secret, allKeys: allKeys) { error in
            // The CLI's sentence ends with the ID of the request. CLI 0.17 has the sentence without a code.
            error.code == "request_exists" || error.message.hasPrefix("An identical request is already pending")
                ? .invalidInput("You asked for this already. The request waits for an answer.") : nil
        }
        guard !request.isGranted, request.isFromMember else { throw VaultError.outcomeUnknown }
        return request
    }

    public func overrideProtection(of secret: SecretAddress, allKeys: Bool, for duration: AccessDuration, reason: String,
                                   reviewed action: ConsentAction.AccessOverride? = nil) async throws -> AccessRequest {
        let arguments = try ProjectArguments.overrideProtection(
            of: secret, allKeys: allKeys, duration: duration, reason: reason, mode: action == nil ? .plain : .desktop)
        let grant = try await ownRequest(arguments, for: action.map(ConsentAction.accessOverride), to: secret,
                                         allKeys: allKeys)
        guard grant.isGranted, grant.isOverride else { throw VaultError.outcomeUnknown }
        return grant
    }

    private func ownRequest(_ arguments: [String], for action: ConsentAction?, to secret: SecretAddress, allKeys: Bool,
                            naming: (ErrorBody) -> VaultError? = { _ in nil }) async throws -> AccessRequest {
        let result = try await change(arguments, for: action, requests: 2, formCodes: Self.formCodes, naming: naming)
        guard let request = try? AccessDecoder.decodeOwn(result.stdout, expecting: secret, allKeys: allKeys, now: Date(),
                                                         maxBytes: limits.changeOutputLimit)
        else { throw VaultError.outcomeUnknown }
        return request
    }

    public func denyAccess(_ id: String) async throws {
        let report = try await change(ProjectArguments.denyAccess(id), requests: 2)
        guard report.id == id, report.status == "denied" else { throw VaultError.outcomeUnknown }
    }

    public func revokeAccess(_ id: String) async throws {
        let report = try await change(ProjectArguments.revokeAccess(id), requests: 2)
        guard report.id == id, let status = report.status, ["cancelled", "denied", "revoked"].contains(status)
        else { throw VaultError.outcomeUnknown }
    }

    public func setProtection(_ isProtected: Bool, of environment: EnvironmentAddress,
                              reviewed action: ConsentAction.AccessUnprotect? = nil) async throws {
        let action = isProtected ? nil : action
        let arguments = try ProjectArguments.setProtection(isProtected, of: environment,
                                                           mode: action == nil ? .plain : .desktop)
        let report = try changeReport(try await change(
            arguments, for: action.map(ConsentAction.accessUnprotect), requests: 2, formCodes: []))
        guard report.projectId == environment.projectID, report.isProtected == isProtected,
              let name = report.environment, AccessRequest.isSameName(name, environment.environment)
        else { throw VaultError.outcomeUnknown }
    }

    // MARK: Service accounts

    public func serviceAccounts(ofProject id: String) async throws -> ServiceAccountList {
        let maxBytes = limits.peopleOutputLimit
        let output = try await read(ProjectArguments.serviceAccounts(projectID: id), timeout: limits.timeout(requests: 1),
                                    outputLimit: maxBytes)
        return try decoded { try ServiceAccountDecoder.decode(output, maxBytes: maxBytes) }
    }

    public func createServiceAccount(_ new: NewServiceAccount, inProject id: String) async throws -> CreatedServiceAccount {
        let new = try new.validated()
        let arguments = try ProjectArguments.createServiceAccount(new, projectID: id)
        var result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 3),
                              outputLimit: limits.changeOutputLimit)
        }
        // The output has the token. It gets no second name, as in `secretValue`.
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        try requireChange(result, formCodes: Self.formCodes.union(["limit_reached"]))
        guard let created = try? ServiceAccountDecoder.decodeCreated(result.stdout, named: new.name,
                                                                     maxBytes: limits.changeOutputLimit)
        else { throw VaultError.outcomeUnknown }
        return created
    }

    public func revokeServiceAccount(_ id: String, inProject projectID: String) async throws {
        let report = try await looking(for: .serviceAccount) {
            try await change(ProjectArguments.revokeServiceAccount(id, projectID: projectID), requests: 2)
        }
        guard report.id == id, report.revoked == true else { throw VaultError.outcomeUnknown }
    }

    // MARK: Running

    /// Codes of a refusal that is about what a sheet sent. The sheet shows the sentence.
    static let formCodes: Set<String> = ["invalid_option", "failed"]
    /// `member add` has codes of its own for an address that nobody has, and for a person who is in already.
    static let memberFormCodes = formCodes.union(["user_not_found", "already_member"])

    /// The CLI says that a row is gone with the ID it was given, and with one code for more than one kind
    /// of thing. The row that was acted on says which it is.
    private func looking<Output>(for object: MissingObject, _ run: () async throws -> Output) async throws -> Output {
        do {
            return try await run()
        } catch VaultError.notFound(let found, _) where found == .item || found == object {
            throw VaultError.notFound(object, detail: nil)
        }
    }

    private func read(_ arguments: [String], timeout: TimeInterval, outputLimit: Int) async throws -> Data {
        try Self.successfulOutput(
            try await execute(arguments: arguments, input: nil, timeout: timeout, outputLimit: outputLimit))
    }

    private func change(_ arguments: [String], requests: Int) async throws -> ChangeReport {
        try await change(arguments, timeout: limits.timeout(requests: requests))
    }

    private func change(_ arguments: [String], timeout: TimeInterval) async throws -> ChangeReport {
        try await report {
            try await execute(arguments: arguments, input: nil, timeout: timeout, outputLimit: limits.changeOutputLimit)
        }
    }

    /// Runs a command that changes something. Once it was started, anything but a clear answer means
    /// that the change may have been made, and the caller must be able to tell that from a failure.
    /// `naming` picks an error by the CLI's own code or sentence, which must not be shown from there.
    func report(redacting secrets: [String] = [], formCodes: Set<String> = [],
                naming: (ErrorBody) -> VaultError? = { _ in nil },
                of run: () async throws -> CommandResult) async throws -> ChangeReport {
        let result = try await started(run)
        try requireChange(result, redacting: secrets, formCodes: formCodes, naming: naming)
        return try changeReport(result)
    }

    /// Of a command that succeeded.
    func changeReport(_ result: CommandResult) throws -> ChangeReport {
        guard let report = try? CLIDocument.decode(ChangeReport.self, from: result.stdout, maxBytes: limits.changeOutputLimit)
        else { throw VaultError.outcomeUnknown }
        return report
    }

    func started(_ run: () async throws -> CommandResult) async throws -> CommandResult {
        do {
            return try await run()
        } catch VaultError.timedOut, VaultError.outputTooLarge {
            throw VaultError.outcomeUnknown
        }
    }

    func requireChange(_ result: CommandResult, redacting secrets: [String] = [], formCodes: Set<String> = [],
                       naming: (ErrorBody) -> VaultError? = { _ in nil }) throws {
        guard result.status != 0 else { return }
        switch Self.failure(of: result, redacting: secrets, formCodes: formCodes, naming: naming) {
        case .network(let detail) where detail?.contains("timed out") == true: throw VaultError.outcomeUnknown
        // It ended without a word, for example because it was killed.
        case .commandFailed(_, detail: nil): throw VaultError.outcomeUnknown
        case let error: throw error
        }
    }

    /// Why a command failed. An error that `naming` picks comes first. A refusal with one of `formCodes`, or
    /// without a code, is about the form.
    static func failure(of result: CommandResult, redacting secrets: [String] = [], formCodes: Set<String> = [],
                        naming: (ErrorBody) -> VaultError? = { _ in nil }) -> VaultError {
        let body = jsonError(result.stdout)
        if let named = body.flatMap(naming) { return named }
        let error = classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout, redacting: secrets)
        if case .commandFailed(_, let sentence?) = error, formCodes.contains(body?.code ?? "failed") {
            return .invalidInput(sentence)
        }
        return error
    }

    private static func successfulOutput(_ result: CommandResult, redacting secrets: [String] = []) throws -> Data {
        try requireSuccess(result, redacting: secrets)
        return result.stdout
    }

    private static func requireSuccess(_ result: CommandResult, redacting secrets: [String] = []) throws {
        guard result.status == 0 else {
            throw classifyFailure(status: result.status, stderr: result.stderr, stdout: result.stdout,
                                  redacting: secrets)
        }
    }

    private func decoded<Output>(_ decode: () throws -> Output) throws -> Output {
        do {
            return try decode()
        } catch {
            throw VaultError.invalidOutput
        }
    }
}

/// The union of what the changing commands print. Each caller checks the keys that its command promises.
struct ChangeReport: Decodable {
    let id: String?
    let projectId: String?
    let environmentId: String?
    let organizationId: String?
    let organizationAccess: String?
    let isArchived: Bool?
    let deleted: Bool?
    let status: String?
    let environment: String?
    let folder: String?
    let key: String?
    let scope: String?
    let version: Double?
    let wasDeleted: Bool?
    let rotateEveryDays: Double?
    let valueType: String?
    let email: String?
    let hasKeys: Bool?
    let member: Member?
    let rotated: Bool?
    let project: Reference?
    let projects: [ApprovedProject]?
    let isProtected: Bool?
    let revoked: Bool?
    let link: Link?
    let removed: [Link]?

    struct Reference: Decodable {
        let id: String
    }

    struct Member: Decodable {
        let id: String
        let role: String?
    }

    /// Of `org approve`. `members` are emails.
    struct ApprovedProject: Decodable {
        let id: String
        let members: [String]
    }

    struct Link: Decodable {
        let projectId: String
        let field: String
        let variable: String

        private enum CodingKeys: String, CodingKey {
            case projectId, field
            case variable = "as"
        }
    }

    func describes(_ address: EnvironmentAddress) -> Bool {
        projectId == address.projectID && environment == address.environment
    }

    func describes(_ address: SecretAddress) -> Bool {
        projectId == address.projectID && environment == address.environment
            && folder == address.folder && key == address.key
    }

    func newID() throws -> String {
        guard let id, VaultListDecoder.isReference(id) else { throw VaultError.outcomeUnknown }
        return id
    }
}
