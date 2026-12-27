import Foundation
@testable import RelicDesktopCore

enum ProjectFixtures {
    static let environment = EnvironmentAddress(projectID: "prj_1", environment: "production")
    static let secret = SecretAddress(projectID: "prj_1", environment: "production", key: "API_KEY")
    static let folderSecret = SecretAddress(projectID: "prj_1", environment: "production", folder: "Web app", key: "API_KEY")

    /// `projects --json` of CLI 0.16.1.
    static let projectsJSON = Data("""
    [
      {
        "id": "prj_1",
        "name": "Shop",
        "slug": "shop",
        "isShared": false,
        "isArchived": false,
        "organization": null,
        "canEdit": true,
        "environments": [
          {
            "id": "env_1",
            "name": "production",
            "color": "red",
            "folders": [
              { "id": "fld_1", "name": "Web app" }
            ]
          },
          { "id": "env_2", "name": "dev", "color": null, "folders": [] }
        ]
      },
      {
        "id": "prj_2",
        "name": "Site",
        "slug": "site",
        "isShared": true,
        "isArchived": true,
        "organization": { "id": "org_1", "name": "Acme" },
        "canEdit": false,
        "environments": []
      }
    ]
    """.utf8)

    /// One project with every field that `cli-additions.md` adds.
    static let detailedProjectJSON = Data("""
    [
      {
        "id": "prj_1", "name": "Shop", "slug": "shop", "isShared": false, "isArchived": false,
        "organization": { "id": "org_1", "name": null }, "canEdit": true,
        "canManage": true, "isRestricted": false, "organizationAccess": "viewer",
        "loadError": "Couldn't reach Relic (network error).",
        "environments": [
          { "id": "env_1", "name": "production", "color": null, "folders": [], "isProtected": true, "rotateEveryDays": 90 },
          { "id": "env_2", "name": "dev", "color": null, "folders": [], "isProtected": false, "rotateEveryDays": null }
        ]
      }
    ]
    """.utf8)

    static let secretsJSON = Data("""
    {
      "projectId": "prj_1",
      "environment": "production",
      "folder": null,
      "folders": ["Web app"],
      "secrets": [
        { "name": "API_KEY", "scope": "server", "folder": null },
        { "name": "API_KEY", "scope": "client", "folder": "Web app" }
      ]
    }
    """.utf8)

    static let detailedSecretsJSON = Data("""
    {
      "projectId": "prj_1", "environment": "production", "folder": null, "folders": [],
      "secrets": [
        { "name": "API_KEY", "scope": "server", "folder": null, "id": "sec_1", "valueType": "number",
          "valueChangedAt": "2026-01-02T03:04:05.678Z", "updatedAt": "2026-02-02T03:04:05.000Z",
          "updatedBy": "ada@example.com", "rotateEveryDays": 30 },
        { "name": "OTHER", "scope": "shared", "folder": null, "id": "sec_2", "valueType": "string",
          "valueChangedAt": "2026-01-02T03:04:05.678Z", "updatedAt": "2026-02-02T03:04:05.000Z",
          "updatedBy": null, "rotateEveryDays": null }
      ]
    }
    """.utf8)

    /// `secrets --json --details` of the CLI at 26f7763.
    static let editorsJSON = Data("""
    {
      "projectId": "prj_1",
      "environment": "production",
      "folder": null,
      "folders": [
        "workers"
      ],
      "secrets": [
        {
          "name": "DATABASE_URL",
          "scope": "server",
          "folder": null,
          "id": "sec_1",
          "valueType": "string",
          "valueChangedAt": "2026-10-01T10:00:01.000Z",
          "updatedAt": "2026-10-01T10:00:01.000Z",
          "updatedBy": "user_1",
          "updatedByEmail": "sam@example.test",
          "rotateEveryDays": 30
        },
        {
          "name": "QUEUE_URL",
          "scope": "server",
          "folder": "workers",
          "id": "sec_2",
          "valueType": "string",
          "valueChangedAt": "2026-10-01T10:00:01.000Z",
          "updatedAt": "2026-10-01T10:00:01.000Z",
          "updatedBy": "user_2",
          "updatedByEmail": null,
          "rotateEveryDays": null
        }
      ]
    }
    """.utf8)

    /// `secrets scope --json` of the CLI at 26f7763.
    static let scopeJSON = Data("""
    {
      "status": "updated",
      "projectId": "prj_1",
      "environment": "production",
      "folder": null,
      "key": "API_KEY",
      "scope": "server"
    }
    """.utf8)

    /// What `project create --json` of the CLI at 26f7763 prints without `--yes`.
    static let paymentJSON = Data("""
    {
      "error": {
        "code": "invalid_option",
        "message": "Adding a project costs $2/month. Re-run with --yes to confirm.",
        "confirmation": "payment",
        "confirmationMessage": "Adding a project costs $2/month."
      }
    }
    """.utf8)

    /// `project create --json` of the CLI at 26f7763 for an account without a plan.
    static let planJSON = Data("""
    {
      "error": {
        "code": "plan_required",
        "message": "Relic Pro is required to create projects. It costs $12/month or $120/year. Upgrade at: https://withrelic.com/dashboard?action=upgrade",
        "upgradeUrl": "https://withrelic.com/dashboard?action=upgrade"
      }
    }
    """.utf8)

    static let rotationJSON = Data("""
    {
      "projectId": "prj_1",
      "projectName": "Shop",
      "generatedAt": "2026-03-01T00:00:00.000Z",
      "summary": { "total": 2, "ok": 0, "dueSoon": 0, "overdue": 1, "noPolicy": 1 },
      "secrets": [
        { "key": "API_KEY", "environment": "production", "folder": null, "ageDays": 58,
          "valueChangedAt": "2026-01-02T03:04:05.678Z", "rotateEveryDays": 30, "policySource": "secret",
          "status": "overdue", "dueAt": "2026-02-01T03:04:05.678Z" },
        { "key": "API_KEY", "environment": "dev", "folder": "Web app", "ageDays": 0,
          "valueChangedAt": "2026-01-02T03:04:05.678Z", "rotateEveryDays": null, "policySource": null,
          "status": "no_policy", "dueAt": null }
      ]
    }
    """.utf8)

    static let valueJSON = Data(#"""
    {
      "projectId": "prj_1",
      "environment": "production",
      "folder": null,
      "key": "API_KEY",
      "value": "synthetic \"value\"\n\ud83d\udd11",
      "scope": "server",
      "valueType": "string"
    }
    """#.utf8)

    static let historyJSON = Data("""
    {
      "key": "API_KEY",
      "environment": "production",
      "folder": null,
      "isDeleted": false,
      "retentionLimit": 10,
      "versions": [
        { "version": 2, "current": true, "changeType": "current",
          "changedAt": "2026-02-02T03:04:05.000Z", "changedBy": "ada@example.com" },
        { "version": 1, "current": false, "changeType": "updated",
          "changedAt": "2026-01-02T03:04:05.678Z", "changedBy": "user_1" }
      ]
    }
    """.utf8)

    static let revealedHistoryJSON = Data("""
    {
      "key": "API_KEY", "environment": "production", "folder": null, "isDeleted": false, "retentionLimit": 10,
      "versions": [
        { "version": 2, "current": true, "changeType": "current", "changedAt": "2026-02-02T03:04:05.000Z",
          "changedBy": "ada@example.com", "value": "synthetic-new" },
        { "version": 1, "current": false, "changeType": "updated", "changedAt": "2026-01-02T03:04:05.678Z",
          "changedBy": "user_1", "value": "synthetic-old" },
        { "version": null, "current": false, "changeType": "deleted", "changedAt": "2026-01-01T03:04:05.678Z",
          "changedBy": "user_1" }
      ]
    }
    """.utf8)

    static func error(_ code: String, _ message: String) -> Data {
        try! JSONEncoder().encode(["error": ["code": code, "message": message]])
    }

    /// An error document with more keys. `extra` is JSON text that starts with a comma.
    static func error(_ code: String, _ message: String, extra: String) -> Data {
        var text = String(decoding: error(code, message), as: UTF8.self)
        text.insert(contentsOf: extra, at: text.index(text.endIndex, offsetBy: -2))
        return Data(text.utf8)
    }

    static func replacing(_ old: String, with new: String, in data: Data) -> Data {
        Data(String(decoding: data, as: UTF8.self).replacingOccurrences(of: old, with: new).utf8)
    }

    // MARK: Models for the store

    static func project(_ id: String = "prj_1", name: String = "Shop",
                        environments: [ProjectEnvironment] = [environment(), environment("env_2", "dev")]) -> Project {
        Project(id: id, name: ListedName(name), environments: environments)
    }

    static func environment(_ id: String = "env_1", _ name: String = "production") -> ProjectEnvironment {
        ProjectEnvironment(id: id, name: ListedName(name))
    }

    static func secretRow(_ key: String, folder: String? = nil) -> ProjectSecret {
        ProjectSecret(key: ListedName(key), folder: folder.map(ListedName.init), scope: .server)
    }

    static let account = Account(id: "user_1", email: "ada@example.com", name: "Ada", plan: "Pro", canWrite: true)
    static let organization = Organization(id: "org_1", name: "Acme", role: "owner")

    static func waitingProject(_ id: String = "prj_9", _ name: String = "Billing", organization: String = "org_1",
                               _ organizationName: String? = "Acme") -> WaitingProject {
        WaitingProject(id: id, name: name, organization: ProjectOrganization(id: organization, name: organizationName))
    }

    static func access(_ id: String, isGranted: Bool, keys: [String] = ["API_KEY"], allKeys: Bool = false,
                       environment: String = "production", folder: String? = nil, isFromMember: Bool = true,
                       createdAt: Date = Date(timeIntervalSince1970: 1_699_999_000),
                       endsAt: Date = Date(timeIntervalSince1970: 1_700_003_600), isMine: Bool = true) -> AccessRequest {
        AccessRequest(id: id, isGranted: isGranted, isFromMember: isFromMember, environment: environment, folder: folder,
                      keys: keys, allKeys: allKeys, requestedDuration: 3600, createdAt: createdAt, endsAt: endsAt,
                      isMine: isMine)
    }

    static let rotation = SecretRotation(status: .overdue, ageDays: 58, valueChangedAt: Date(timeIntervalSince1970: 0),
                                         rotateEveryDays: 30, policySource: .secret,
                                         dueAt: Date(timeIntervalSince1970: 86_400 * 30))

    static func report(_ keys: [String], in environment: String = "production") -> RotationReport {
        RotationReport(environments: [environment: Dictionary(uniqueKeysWithValues: keys.map { (SecretID(key: $0), rotation) })])
    }

    /// Two rows that can be restored, and one that can't.
    static func comparison(canRestore: Bool = true, unchanged: Int = 3, version: Int = 2) -> TimelineComparison {
        TimelineComparison(
            projectID: "prj_1", environment: "production", at: Date(timeIntervalSince1970: 1_700_000_000), canRestore: canRestore,
            unchanged: unchanged, rows: [
                TimelineRow(id: 0, key: "API_KEY", status: .changed, changes: [.value], version: version, isRestorable: true),
                TimelineRow(id: 1, key: "OLD_KEY", status: .removed, isDeleted: true, version: 1, isRestorable: true),
                TimelineRow(id: 2, key: "NEW_KEY", status: .added, blocked: .wouldDelete),
            ])
    }

    static func preview(_ name: String, expiresAt: Date = Date(timeIntervalSince1970: 1_700_086_400)) -> Preview {
        Preview(name: name, source: "dev", keys: ["API_KEY"], expiresAt: expiresAt,
                createdAt: Date(timeIntervalSince1970: 1_700_000_000))
    }

    static func history() -> SecretHistory {
        SecretHistory(isDeleted: false, retentionLimit: 10, versions: [
            SecretVersion(id: 0, version: 2, isCurrent: true, changeType: .current,
                          changedAt: Date(timeIntervalSince1970: 2), changedBy: "ada"),
            SecretVersion(id: 1, version: 1, isCurrent: false, changeType: .updated,
                          changedAt: Date(timeIntervalSince1970: 1), changedBy: "ada"),
            SecretVersion(id: 2, version: nil, isCurrent: false, changeType: .deleted,
                          changedAt: Date(timeIntervalSince1970: 0), changedBy: "ada"),
        ])
    }
}

/// Records every call as text, answers from its properties and can hold calls until they are released.
actor MockProjectClient: ProjectClient {
    var tree: Result<ProjectTree, VaultError>
    var single: Result<Project, VaultError>?
    var secrets: Result<SecretList, VaultError>
    /// By the environment's name, before `secrets`.
    var secretsByEnvironment: [String: Result<SecretList, VaultError>] = [:]
    var report: Result<RotationReport, VaultError>
    var value: Result<RevealedSecret, VaultError> = .success(RevealedSecret(value: SecretValue("synthetic-value")))
    var versions: Result<SecretHistory, VaultError> = .success(ProjectFixtures.history())
    var versionValues: [Int: SecretValue] = [2: SecretValue("synthetic-new"), 1: SecretValue("synthetic-old")]
    var person: Result<Account, VaultError> = .success(ProjectFixtures.account)
    var organizations: Result<[Organization], VaultError> = .success([ProjectFixtures.organization])
    var waitingProjectsFound: Result<[WaitingProject], VaultError> = .success([])
    /// Not in `calls`: every load of the projects makes one beside it.
    private(set) var waitingLookups = 0
    /// The lookups that were cancelled before they answered.
    private(set) var cancelledLookups = 0
    var numbers: Result<PlanLimits, VaultError> = .success(PlanLimits(projects: .init(used: 1, limit: 3), shares: .init(used: 0, limit: 3)))
    var people: Result<CollaboratorList, VaultError> = .success(CollaboratorList(collaborators: []))
    var waitingMembers: Result<[WaitingMember], VaultError> = .success([])
    var rotations: Result<[PendingRotation], VaultError> = .success([])
    var access: Result<AccessList, VaultError> = .success(AccessList(requests: []))
    var accounts: Result<ServiceAccountList, VaultError> = .success(ServiceAccountList(accounts: []))
    var removalRotates = true
    var allowed: Result<AllowedEmailList, VaultError> = .success(AllowedEmailList(emails: []))
    var shares: Result<EnvironmentShareList, VaultError> = .success(EnvironmentShareList(ownKey: "ab12"))
    var previewList: Result<PreviewList, VaultError> = .success(PreviewList())
    var hasKeys = true
    var plan: Result<ImportPlan, VaultError> = .success(ImportPlan(environment: "production", created: ["NEW_KEY"]))
    var imported = ImportResult(created: 1)
    var exported = ExportReport()
    var comparison: Result<TimelineComparison, VaultError> = .success(ProjectFixtures.comparison())
    var overrideEnd = Date(timeIntervalSince1970: 1_700_001_800)
    var changeError: VaultError?
    private(set) var calls: [String] = []
    /// False is a CLI that asks for no consent.
    var hasReviews = false
    var reviewError: VaultError?
    /// Changes the fields of what `reviewAccess` and the reviews of environment shares return.
    var requestChanges: [String: String] = [:]
    /// The reviews that came before a command. They aren't in `calls`, because they change nothing.
    private(set) var reviews: [String] = []
    private var heldNames: Set<String> = []
    private var waiting: [String: CheckedContinuation<Void, Never>] = [:]

    init(projects: [Project] = [ProjectFixtures.project()], secrets: [ProjectSecret] = [ProjectFixtures.secretRow("API_KEY")]) {
        tree = .success(ProjectTree(projects: projects))
        self.secrets = .success(SecretList(secrets: secrets))
        report = .success(ProjectFixtures.report(["API_KEY"]))
    }

    func setTree(_ result: Result<ProjectTree, VaultError>) { tree = result }
    func setSingle(_ result: Result<Project, VaultError>?) { single = result }
    func setSecrets(_ result: Result<SecretList, VaultError>) { secrets = result }
    func setSecrets(_ result: Result<SecretList, VaultError>, in environment: String) {
        secretsByEnvironment[environment] = result
    }
    func setReport(_ result: Result<RotationReport, VaultError>) { report = result }
    func setValue(_ result: Result<RevealedSecret, VaultError>) { value = result }
    func setVersions(_ result: Result<SecretHistory, VaultError>) { versions = result }
    func setAccount(_ result: Result<Account, VaultError>) { person = result }
    func setOrganizations(_ result: Result<[Organization], VaultError>) { organizations = result }
    func setWaitingProjects(_ result: Result<[WaitingProject], VaultError>) { waitingProjectsFound = result }
    func setLimits(_ result: Result<PlanLimits, VaultError>) { numbers = result }
    func setPeople(_ result: Result<CollaboratorList, VaultError>) { people = result }
    func setWaiting(_ result: Result<[WaitingMember], VaultError>) { waitingMembers = result }
    func setRotations(_ result: Result<[PendingRotation], VaultError>) { rotations = result }
    func setAccess(_ result: Result<AccessList, VaultError>) { access = result }
    func setAccounts(_ result: Result<ServiceAccountList, VaultError>) { accounts = result }
    func setAllowed(_ result: Result<AllowedEmailList, VaultError>) { allowed = result }
    func setShares(_ result: Result<EnvironmentShareList, VaultError>) { shares = result }
    func setPreviews(_ result: Result<PreviewList, VaultError>) { previewList = result }
    func setPlan(_ result: Result<ImportPlan, VaultError>) { plan = result }
    func setComparison(_ result: Result<TimelineComparison, VaultError>) { comparison = result }
    func setExported(_ report: ExportReport) { exported = report }
    func setHasKeys(_ hasKeys: Bool) { self.hasKeys = hasKeys }
    func setRemovalRotates(_ rotates: Bool) { removalRotates = rotates }
    func setChangeError(_ error: VaultError?) { changeError = error }
    func setReviews(_ hasReviews: Bool, error: VaultError? = nil) {
        self.hasReviews = hasReviews
        reviewError = error
    }
    func setRequestChanges(_ changes: [String: String]) { requestChanges = changes }
    func resetCalls() {
        calls = []
        reviews = []
    }

    /// The next call whose text starts with `name` waits for `release(name)`.
    func hold(_ name: String) { heldNames.insert(name) }
    func isHolding(_ name: String) -> Bool { waiting[name] != nil }
    func release(_ name: String) { waiting.removeValue(forKey: name)?.resume() }

    private func record(_ call: String) async {
        calls.append(call)
        await waitIfHeld(call)
    }

    private func review(_ call: String, _ index: Int, _ changes: [String: Any]) async throws -> ConsentAction? {
        reviews.append(call)
        let error = reviewError, action = hasReviews ? ConsentFixtures.action(index, changes) : nil
        await waitIfHeld("check \(call)")
        if let error { throw error }
        return action
    }

    private func waitIfHeld(_ call: String) async {
        guard let name = heldNames.first(where: call.hasPrefix) else { return }
        heldNames.remove(name)
        await withCheckedContinuation { waiting[name] = $0 }
    }

    private func change(_ call: String) async throws {
        let error = changeError
        await record(call)
        if let error { throw error }
    }

    // Answers are read before a call can be held, so a held call returns what was true when it started.
    func listProjects() async throws -> ProjectTree {
        let result = tree
        await record("projects")
        return try result.get()
    }

    /// Hold it with "lookup".
    func waitingProjects() async throws -> [WaitingProject] {
        let result = waitingProjectsFound
        waitingLookups += 1
        await waitIfHeld("lookup")
        if Task.isCancelled { cancelledLookups += 1 }
        return try result.get()
    }

    func loadProject(_ id: String) async throws -> Project {
        let result = single ?? tree.flatMap { tree in
            tree.projects.first { $0.id == id }.map { .success($0) } ?? .failure(.notFound(.project, detail: nil))
        }
        await record("project \(id)")
        return try result.get()
    }

    func listSecrets(in environment: EnvironmentAddress) async throws -> SecretList {
        let result = secretsByEnvironment[environment.environment] ?? secrets
        await record("secrets \(environment.environment)")
        return try result.get()
    }

    func rotationReport(forProject id: String) async throws -> RotationReport {
        let result = report
        await record("report \(id)")
        return try result.get()
    }

    func secretValue(_ secret: SecretAddress) async throws -> RevealedSecret {
        let result = value
        await record("value \(secret.folder ?? "")/\(secret.key)")
        return try result.get()
    }

    func history(of secret: SecretAddress) async throws -> SecretHistory {
        let result = versions
        await record("history \(secret.key)")
        return try result.get()
    }

    func value(ofVersion version: Int, of secret: SecretAddress) async throws -> SecretValue {
        let value = versionValues[version]
        await record("reveal \(secret.key) \(version)")
        guard let value else { throw VaultError.notFound(.version, detail: nil) }
        return value
    }

    func account() async throws -> Account {
        let result = person
        await record("account")
        return try result.get()
    }

    func listOrganizations() async throws -> [Organization] {
        let result = organizations
        await record("organizations")
        return try result.get()
    }

    func setSecret(_ secret: SecretAddress, to value: SecretValue, scope: SecretScope?, type: SecretValueType?,
                   replacing: Bool) async throws -> SecretWriteResult {
        try await change("\(type.map { "\($0.rawValue) " } ?? "")" + "\(replacing ? "replace" : "set") \(secret.folder ?? "")/\(secret.key)")
        return .created
    }

    func setScope(_ scope: SecretScope, of secret: SecretAddress) async throws -> Bool {
        try await change("scope \(secret.folder ?? "")/\(secret.key) \(scope.rawValue)")
        return true
    }

    func deleteSecret(_ secret: SecretAddress) async throws { try await change("delete \(secret.key)") }

    func restoreSecret(_ secret: SecretAddress, toVersion version: Int) async throws -> SecretRestoreResult {
        try await change("restore \(secret.key) \(version)")
        return SecretRestoreResult(changed: true, wasDeleted: false)
    }

    func setRotationPolicy(_ target: RotationTarget, everyDays days: Int?) async throws {
        let name = switch target {
        case .secret(let address): "secret \(address.key)"
        case .environment(let address): "environment \(address.environment)"
        }
        try await change("rotation \(name) \(days.map(String.init) ?? "none")")
    }

    private func name(of place: PlaceAddress, _ at: Date) -> String {
        [place.environment, place.folder].compactMap { $0 }.joined(separator: "/") + " \(Int(at.timeIntervalSince1970))"
    }

    func timeline(of place: PlaceAddress, at: Date) async throws -> TimelineComparison {
        let result = comparison
        await record("timeline \(name(of: place, at))")
        return try result.get()
    }

    func restoreTimeline(_ rows: [TimelineRow], of place: PlaceAddress, at: Date) async throws {
        try await change("bring back \(name(of: place, at)) \(rows.map(\.key.exact).joined(separator: ","))")
    }

    func createEnvironment(named name: String, inProject projectID: String) async throws -> String {
        try await change("create environment \(name)")
        return "env_new"
    }

    func renameEnvironment(_ id: String, inProject projectID: String, to name: String) async throws {
        try await change("rename environment \(id) \(name)")
    }

    func deleteEnvironment(_ id: String, inProject projectID: String) async throws {
        try await change("delete environment \(id)")
    }

    func createFolder(named name: String, inEnvironment environmentID: String, project projectID: String) async throws -> String {
        try await change("create folder \(name)")
        return "fld_new"
    }

    func renameFolder(_ id: String, inEnvironment environmentID: String, project projectID: String, to name: String) async throws {
        try await change("rename folder \(id) \(name)")
    }

    func deleteFolder(_ id: String, inEnvironment environmentID: String, project projectID: String) async throws {
        try await change("delete folder \(id)")
    }

    func createProject(named name: String, in organization: OrganizationPlacement?, priceConfirmed: Bool) async throws -> String {
        try await change("create project \(name)\(priceConfirmed ? " confirmed" : "")")
        return "prj_new"
    }

    func renameProject(_ id: String, to name: String) async throws { try await change("rename project \(id) \(name)") }
    func archiveProject(_ id: String) async throws { try await change("archive project \(id)") }

    func unarchiveProject(_ id: String, priceConfirmed: Bool) async throws {
        try await change("unarchive project \(id)\(priceConfirmed ? " confirmed" : "")")
    }

    func moveProject(_ id: String, to organization: OrganizationPlacement) async throws {
        try await change("move project \(id) \(organization.organizationID)")
    }

    func setOrganizationAccess(_ access: OrganizationAccess, ofProject id: String) async throws {
        try await change("access project \(id) \(access.rawValue)")
    }

    func limits(forProject id: String?) async throws -> PlanLimits {
        let result = numbers
        await record("limits\(id.map { " \($0)" } ?? "")")
        return try result.get()
    }

    func collaborators(ofProject id: String) async throws -> CollaboratorList {
        let result = people
        await record("people \(id)")
        return try result.get()
    }

    func waitingMembers(ofOrganization id: String) async throws -> [WaitingMember] {
        let result = waitingMembers
        await record("waiting \(id)")
        return try result.get()
    }

    func allowedEmails() async throws -> AllowedEmailList {
        let result = allowed
        await record("allowed")
        return try result.get()
    }

    func allowEmail(_ email: String) async throws -> AllowedEmailAnswer {
        try await change("allow \(email)")
        return AllowedEmailAnswer(email: email.trimmingCharacters(in: .whitespaces).lowercased(), hasKeys: hasKeys)
    }

    func disallowEmail(_ email: String) async throws { try await change("disallow \(email)") }

    func environmentShares() async throws -> EnvironmentShareList {
        let result = shares
        await record("shares")
        return try result.get()
    }

    /// There is no plain way to share, so this has a review also without `hasReviews`.
    private func shareReview(_ call: String, _ index: Int, _ changes: [String: Any]) async throws -> ConsentAction.EnvironmentShare {
        reviews.append(call)
        let error = reviewError, action = ConsentFixtures.action(index, changes.merging(requestChanges) { $1 })
        await waitIfHeld("check \(call)")
        if let error { throw error }
        switch action {
        case .environmentShare(let share), .environmentRefresh(let share): return share
        default: fatalError()
        }
    }

    func reviewEnvironmentShare(of environment: EnvironmentAddress, id: String,
                                with email: String) async throws -> ConsentAction.EnvironmentShare {
        try await shareReview("share \(environment.environment) \(id) \(email)", 2, [
            "projectId": environment.projectID, "environmentId": id, "environment": environment.environment,
            "recipientEmail": email.lowercased(), "revision": 1,
        ])
    }

    func reviewShareRefresh(_ id: String) async throws -> ConsentAction.EnvironmentShare {
        try await shareReview("refresh \(id)", 3, ["shareId": id])
    }

    func shareEnvironment(with email: String, reviewed: ConsentAction.EnvironmentShare) async throws {
        try await change("share \(reviewed.environment) \(email) consented \(reviewed.recipientEmail)")
    }

    func refreshShare(reviewed: ConsentAction.EnvironmentShare) async throws {
        try await change("refresh \(reviewed.shareId ?? "-") consented")
    }

    func revokeShare(_ id: String) async throws { try await change("revoke share \(id)") }

    func previews(ofProject id: String) async throws -> PreviewList {
        let result = previewList
        await record("previews \(id)")
        return try result.get()
    }

    func createPreview(_ draft: PreviewDraft) async throws {
        let place = [draft.place.environment, draft.place.folder].compactMap { $0 }.joined(separator: "/")
        try await change("create preview \(draft.name) \(draft.place.projectID) \(place) "
            + "\(draft.keys.joined(separator: ",")) \(draft.lifetime.rawValue)")
    }

    func deletePreview(named name: String, inProject id: String) async throws {
        try await change("delete preview \(name) \(id)")
    }

    func pendingRotations() async throws -> [PendingRotation] {
        let result = rotations
        await record("rotations")
        return try result.get()
    }

    func reviewCollaborator(_ email: String, role: CollaboratorRole?, inProject id: String) async throws -> ConsentAction.MemberAdd? {
        // The CLI names the form of the address that found the account.
        let action = try await review("add \(email) \(role?.rawValue ?? "none") \(id)", 5,
                                      ["email": email.lowercased(), "role": role?.rawValue ?? "viewer", "projectId": id])
        if case .memberAdd(let member)? = action { return member } else { return nil }
    }

    func addCollaborator(_ email: String, role: CollaboratorRole?, toProject id: String, priceConfirmed: Bool,
                         reviewed: ConsentAction.MemberAdd?) async throws {
        try await change("add \(email) \(role?.rawValue ?? "none") \(id)\(priceConfirmed ? " confirmed" : "")"
            + (reviewed.map { " consented \($0.email)" } ?? ""))
    }

    func setRole(_ role: CollaboratorRole, ofCollaborator shareID: String, inProject id: String) async throws {
        try await change("role \(shareID) \(role.rawValue)")
    }

    func removeCollaborator(_ shareID: String, fromProject id: String) async throws -> Bool {
        try await change("remove \(shareID)")
        return removalRotates
    }

    func reviewGiveAccess(to email: String, inProject id: String, ofOrganization organizationID: String) async throws -> ConsentAction.OrgApprove? {
        // The row and the review both have the address as the account has it.
        let member = ["userId": "usr_1", "email": email, "name": "Bob", "keyFingerprint": "ab12"]
        let project: [String: Any] = ["projectId": id, "projectName": "Shop", "keyVersion": 2, "members": [member]]
        let action = try await review("give \(email) \(id) \(organizationID)", 8, ["organizationId": organizationID, "projects": [project]])
        if case .orgApprove(let approval)? = action { return approval } else { return nil }
    }

    func giveAccess(to email: String, inProject id: String, ofOrganization organizationID: String,
                    reviewed: ConsentAction.OrgApprove?) async throws {
        try await change("give \(email) \(id) \(organizationID)"
            + (reviewed.map { " consented \($0.projects.flatMap(\.members).map(\.email).joined(separator: ","))" } ?? ""))
    }

    func rotateKey(ofProject id: String) async throws { try await change("rotate \(id)") }

    func accessList(ofProject id: String) async throws -> AccessList {
        let result = access
        await record("access \(id)")
        return try result.get()
    }

    func requestAccess(to secret: SecretAddress, allKeys: Bool, for duration: AccessDuration,
                       reason: String) async throws -> AccessRequest {
        try await change("request \(allKeys ? "all" : secret.key) \(duration.rawValue)")
        return ProjectFixtures.access("acc_new", isGranted: false)
    }

    func reviewOverride(of secret: SecretAddress, environmentID: String, folderID: String?, allKeys: Bool,
                        for duration: AccessDuration, reason: String) async throws -> ConsentAction.AccessOverride? {
        let place = environmentID + (folderID.map { "/\($0)" } ?? "")
        let action = try await review("override \(place) \(allKeys ? "all" : secret.key) \(duration.rawValue)", 7, [:])
        if case .accessOverride(let override)? = action { return override } else { return nil }
    }

    func overrideProtection(of secret: SecretAddress, allKeys: Bool, for duration: AccessDuration, reason: String,
                            reviewed: ConsentAction.AccessOverride?) async throws -> AccessRequest {
        try await change("override \(allKeys ? "all" : secret.key) \(duration.rawValue)\(reviewed == nil ? "" : " consented")")
        return ProjectFixtures.access("acc_new", isGranted: true, endsAt: overrideEnd)
    }

    func reviewAccess(_ id: String, for duration: AccessDuration?) async throws -> ConsentAction.AccessApprove {
        try await change("review \(id) \(duration?.rawValue ?? "-")")
        let changes = (["requestId": id, "durationMs": duration?.milliseconds ?? 1_800_000] as [String: Any]).merging(requestChanges) { $1 }
        guard case .accessApprove(let request) = ConsentFixtures.action(1, changes) else { fatalError() }
        return request
    }

    func approveAccess(_ review: ConsentAction.AccessApprove, for duration: AccessDuration?) async throws -> Date {
        try await change("approve \(review.requestId) \(duration?.rawValue ?? "-")")
        return overrideEnd
    }

    func denyAccess(_ id: String) async throws { try await change("deny \(id)") }
    func revokeAccess(_ id: String) async throws { try await change("revoke \(id)") }

    func reviewUnprotection(of environment: EnvironmentAddress, id: String) async throws -> ConsentAction.AccessUnprotect? {
        let action = try await review("unprotect \(environment.environment) \(id)", 6, [:])
        if case .accessUnprotect(let removal)? = action { return removal } else { return nil }
    }

    func setProtection(_ isProtected: Bool, of environment: EnvironmentAddress,
                       reviewed: ConsentAction.AccessUnprotect?) async throws {
        try await change("\(isProtected ? "protect" : "unprotect") \(environment.environment)\(reviewed == nil ? "" : " consented")")
    }

    func serviceAccounts(ofProject id: String) async throws -> ServiceAccountList {
        let result = accounts
        await record("service accounts \(id)")
        return try result.get()
    }

    func importPlan(of path: String, into place: EnvironmentPlace) async throws -> ImportPlan {
        let result = plan
        await record("plan \(path) \(place.environmentID)\(place.folderID.map { "/\($0)" } ?? "")")
        return try result.get()
    }

    func importSecrets(from path: String, into place: EnvironmentPlace, existing: ExistingSecrets?) async throws -> ImportResult {
        try await change("import \(path) \(place.environmentID)\(place.folderID.map { "/\($0)" } ?? "") \(existing.map { "\($0)" } ?? "none")")
        return imported
    }

    func exportSecrets(of place: EnvironmentPlace, as format: ExportFormat, to path: String, locations: Int) async throws -> ExportReport {
        try await change("export \(place.environmentID)\(place.folderID.map { "/\($0)" } ?? "") \(format) \(path) \(locations)")
        return exported
    }

    func createServiceAccount(_ new: NewServiceAccount, inProject id: String) async throws -> CreatedServiceAccount {
        try await change("create account \(new.name)")
        return CreatedServiceAccount(id: "sac_new", name: new.name, token: SecretValue("synthetic-token"))
    }

    func revokeServiceAccount(_ id: String, inProject projectID: String) async throws {
        try await change("revoke account \(id)")
    }
}

/// An authenticator whose prompt stays open until the test answers it.
actor HeldAuthenticator: UserAuthenticating {
    private(set) var reasons: [String] = []
    private var prompts: [CheckedContinuation<Void, any Error>] = []

    var openPrompts: Int { prompts.count }

    func authenticate(reason: String) async throws {
        reasons.append(reason)
        try await withCheckedThrowingContinuation { prompts.append($0) }
    }

    /// Answers the oldest open prompt.
    func answer(_ result: Result<Void, any Error> = .success(())) {
        prompts.removeFirst().resume(with: result)
    }
}

@MainActor
final class MockClipboard: SecretClipboard {
    private(set) var written: [SecretValue] = []
    private(set) var clears = 0

    func write(_ value: SecretValue) { written.append(value) }
    func clearIfUnchanged() { clears += 1 }
}

/// Runs delayed actions when the test moves the time.
@MainActor
final class ManualTimer {
    private let clock: TestClock
    private var actions: [Int: (at: Date, run: @MainActor () -> Void)] = [:]
    private var next = 0

    init(clock: TestClock) { self.clock = clock }

    var pending: Int { actions.count }

    var timer: DelayTimer {
        DelayTimer { [self] seconds, action in
            next += 1
            let id = next
            actions[id] = (clock.now.addingTimeInterval(seconds), action)
            return { [self] in actions[id] = nil }
        }
    }

    func advance(_ seconds: TimeInterval) {
        clock.advance(seconds)
        for (id, action) in actions.sorted(by: { $0.key < $1.key }) where action.at <= clock.now {
            guard actions.removeValue(forKey: id) != nil else { continue }
            action.run()
        }
    }
}
