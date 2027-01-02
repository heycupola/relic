import RelicDesktopCore
import SwiftUI

/// The sheet that the router has open. What it is about is looked up by ID once, when it opens:
/// the lists are loaded again before a change has answered, and what a sheet says must not
/// change under the person. Every sheet has one size from the moment it opens.
struct SheetHost: View {
    private enum Content {
        case credential(CredentialKind)
        case newSecret(Project, ProjectEnvironment, folder: ProjectFolder.ID?)
        case editValue(SecretContext)
        case rotation(RotationSubject)
        case name(NameSubject)
        case newProject
        case move(Project)
        case changePassword(ChangePasswordSheet.Way)
        case recoveryCode
        case checkRecoveryCode
        case approveDevice
        /// With the email of the account that is signed in. Nil while the CLI hasn't said it.
        case allowedEmails(account: String?)
        /// With the same email.
        case environmentShares(account: String?)
        case shareEnvironment(Project, ProjectEnvironment)
        /// With what the page knew when the sheet opened: the plan's numbers and who is there already.
        case addCollaborator(Project, seats: PlanLimits.Count?, known: Set<String>)
        case newServiceAccount(Project)
        case previews(Project)
        /// With the row that was clicked, which names the environment until the CLI has answered.
        case approveAccess(Project, AccessRequest)
        /// With why a request can't be sent, when only an override is left.
        case access(SecretContext, AccessMode, requestBlock: String?)
        /// With the names of the item's fields, when its detail is loaded.
        case editItem(VaultItem, present: [String])
        /// With whether the item has a date of its own, which is what can be removed.
        case itemExpiry(VaultItem, hasOwnDate: Bool)
        /// With the names of the item's fields, which only its loaded detail has.
        case linkItem(VaultItem, fields: [String])
        case importSecrets(path: String, Project, ProjectEnvironment, ProjectFolder?)
        case timeline(Project, ProjectEnvironment, ProjectFolder?)
        case compare(Project, ProjectEnvironment)
        /// What the sheet was about left the lists before it could open.
        case nothing
    }

    let environment: AppEnvironment
    let onCredentialSaved: (String) -> Void
    let focusList: @MainActor () -> Void

    @State private var content: Content

    init(environment: AppEnvironment, sheet: WindowRouter.Sheet, onCredentialSaved: @escaping (String) -> Void,
         focusList: @escaping @MainActor () -> Void) {
        self.environment = environment
        self.onCredentialSaved = onCredentialSaved
        self.focusList = focusList
        _content = State(initialValue: Self.content(of: sheet, in: environment))
    }

    var body: some View {
        let size = size
        sheet
            .frame(width: size.width, height: size.height)
            .modifier(FittedSheet())
    }

    @ViewBuilder
    private var sheet: some View {
        switch content {
        case .credential(let kind):
            AddCredentialView(
                store: environment.store,
                settings: environment.settings,
                initialName: "",
                initialKind: kind,
                chooseFile: environment.actions.chooseItemFile,
                onCancel: { environment.router.closeSheet() },
                onSaved: onCredentialSaved
            )
        case .newSecret(let project, let listed, let folder):
            SecretSheet(environment: environment, project: project, listed: listed, folder: folder, focusList: focusList)
        case .editValue(let context):
            SecretSheet(environment: environment, editing: context, focusList: focusList)
        case .rotation(let subject):
            RotationSheet(environment: environment, subject: subject)
        case .name(let subject):
            NameSheet(environment: environment, subject: subject)
        case .newProject:
            NewProjectSheet(environment: environment)
        case .move(let project):
            MoveProjectSheet(environment: environment, project: project)
        case .changePassword(let way):
            ChangePasswordSheet(environment: environment, way: way)
        case .recoveryCode:
            RecoveryCodeSheet(environment: environment)
        case .checkRecoveryCode:
            CheckRecoveryCodeSheet(environment: environment)
        case .approveDevice:
            ApproveDeviceSheet(environment: environment)
        case .allowedEmails(let account):
            AllowedEmailsSheet(environment: environment, account: account)
        case .environmentShares(let account):
            EnvironmentSharesSheet(environment: environment, account: account)
        case .shareEnvironment(let project, let listed):
            ShareEnvironmentSheet(environment: environment, project: project, listed: listed)
        case .addCollaborator(let project, let seats, let known):
            AddCollaboratorSheet(environment: environment, project: project, seats: seats, known: known)
        case .newServiceAccount(let project):
            NewServiceAccountSheet(environment: environment, project: project)
        case .previews(let project):
            PreviewsSheet(environment: environment, project: project)
        case .approveAccess(let project, let request):
            ApproveAccessSheet(environment: environment, project: project, listed: request)
        case .access(let context, let mode, let requestBlock):
            AccessSheet(environment: environment, context: context, mode: mode, requestBlock: requestBlock)
        case .editItem(let item, let present):
            EditItemSheet(environment: environment, item: item, present: present)
        case .itemExpiry(let item, let hasOwnDate):
            ItemExpirySheet(environment: environment, item: item, hasOwnDate: hasOwnDate)
        case .linkItem(let item, let fields):
            LinkItemSheet(environment: environment, item: item, fields: fields)
        case .importSecrets(let path, let project, let listed, let folder):
            ImportSheet(environment: environment, path: path, project: project, listed: listed, folder: folder)
        case .timeline(let project, let listed, let folder):
            TimelineSheet(environment: environment, project: project, listed: listed, folder: folder)
        case .compare(let project, let listed):
            CompareSheet(environment: environment, project: project, listed: listed)
        case .nothing:
            Color.clear
                .onAppear { environment.router.closeSheet() }
        }
    }

    private var size: CGSize {
        let designed: CGSize
        switch content {
        case .credential:
            // This sheet has its own height for the system's rows.
            return AddCredentialView.sheetSize
        case .newSecret(_, let listed, _):
            designed = SecretSheet.newSize(in: listed)
        case .editValue:
            designed = SecretSheet.editSize
        case .rotation:
            designed = RotationSheet.size
        case .name(let subject):
            designed = NameSheet.size(of: subject)
        case .newProject:
            designed = NewProjectSheet.size
        case .move:
            designed = MoveProjectSheet.size
        case .changePassword:
            designed = ChangePasswordSheet.size
        case .recoveryCode:
            designed = RecoveryCodeSheet.size
        case .checkRecoveryCode:
            designed = CheckRecoveryCodeSheet.size
        case .approveDevice:
            designed = ApproveDeviceSheet.size
        case .allowedEmails:
            designed = AllowedEmailsSheet.size
        case .environmentShares:
            designed = EnvironmentSharesSheet.size
        case .shareEnvironment:
            designed = ShareEnvironmentSheet.size
        case .addCollaborator(let project, _, _):
            designed = AddCollaboratorSheet.size(of: project)
        case .newServiceAccount:
            designed = NewServiceAccountSheet.size
        case .previews:
            designed = PreviewsSheet.size
        case .approveAccess:
            designed = ApproveAccessSheet.size
        case .access:
            designed = AccessSheet.size
        case .editItem:
            // The form of New Credential, at its size.
            return AddCredentialView.sheetSize
        case .itemExpiry:
            designed = ItemExpirySheet.size
        case .linkItem:
            designed = LinkItemSheet.size
        case .importSecrets:
            designed = ImportSheet.size
        case .timeline:
            designed = TimelineSheet.size
        case .compare:
            designed = CompareSheet.size
        case .nothing:
            return CGSize(width: 420, height: 208)
        }
        return CGSize(width: designed.width, height: designed.height + SheetMetrics.formAllowance)
    }

    // MARK: What a sheet is about

    private static func content(of sheet: WindowRouter.Sheet, in environment: AppEnvironment) -> Content {
        let projects = environment.projects
        switch sheet {
        case .newCredential:
            return .credential(credentialKind(in: environment))
        case .newSecret(let environmentID, let folderID):
            guard let found = projects.environment(environmentID) else { return .nothing }
            return .newSecret(found.project, found.environment, folder: folderID)
        case .editValue(let ref):
            guard let context = secret(ref, in: projects) else { return .nothing }
            return .editValue(context)
        case .secretRotation(let ref):
            guard let context = secret(ref, in: projects) else { return .nothing }
            return .rotation(.secret(context))
        case .environmentRotation(let id):
            guard let found = projects.environment(id) else { return .nothing }
            return .rotation(.environment(found.environment, in: found.project))
        case .newEnvironment(let projectID):
            guard let project = projects.project(projectID) else { return .nothing }
            return .name(.newEnvironment(in: project))
        case .renameEnvironment(let id):
            guard let found = projects.environment(id) else { return .nothing }
            return .name(.renameEnvironment(found.environment, in: found.project))
        case .newFolder(let environmentID):
            guard let found = projects.environment(environmentID) else { return .nothing }
            return .name(.newFolder(in: found.environment, project: found.project))
        case .renameFolder(let folderID, let environmentID):
            guard let found = projects.environment(environmentID),
                  let folder = found.environment.folders.first(where: { $0.id == folderID }) else { return .nothing }
            return .name(.renameFolder(folder, in: found.environment, project: found.project))
        case .renameProject(let id):
            guard let project = projects.project(id) else { return .nothing }
            return .name(.renameProject(project))
        case .newProject:
            return .newProject
        case .moveProject(let id):
            guard let project = projects.project(id) else { return .nothing }
            return .move(project)
        case .changePassword:
            return .changePassword(.currentPassword)
        case .resetPassword:
            return .changePassword(.thisMac)
        case .recoveryCode:
            return .recoveryCode
        case .checkRecoveryCode:
            return .checkRecoveryCode
        case .approveDevice:
            return .approveDevice
        case .allowedEmails:
            return .allowedEmails(account: projects.account?.email)
        case .environmentShares:
            return .environmentShares(account: projects.account?.email)
        case .shareEnvironment(let id):
            guard let found = projects.environment(id) else { return .nothing }
            return .shareEnvironment(found.project, found.environment)
        case .addCollaborator(let id):
            guard let project = projects.project(id) else { return .nothing }
            let people = projects.people[id]
            return .addCollaborator(
                project, seats: people?.seats,
                known: Set((people?.collaborators ?? []).map { $0.email.lowercased() })
            )
        case .newServiceAccount(let id):
            guard let project = projects.project(id) else { return .nothing }
            return .newServiceAccount(project)
        case .previews(let id):
            guard let project = projects.project(id) else { return .nothing }
            return .previews(project)
        case .approveAccess(let id, let projectID):
            guard let project = projects.project(projectID),
                  let request = projects.access[projectID]?.requests.first(where: { $0.id == id && !$0.isGranted })
            else { return .nothing }
            return .approveAccess(project, request)
        case .access(let ref, let mode):
            guard let context = secret(ref, in: projects) else { return .nothing }
            return .access(context, mode, requestBlock: requestBlock(for: context, in: projects))
        case .editItem(let id):
            guard let item = item(id, in: environment) else { return .nothing }
            var present: [String] = []
            if case .loaded(let detail)? = environment.store.details[id] { present = detail.fields }
            return .editItem(item, present: present)
        case .itemExpiry(let id):
            guard let item = item(id, in: environment) else { return .nothing }
            // The list's date of a certificate can be the certificate's own end. The detail says
            // whether the item has a date that was set, and without it there is none to remove.
            var hasOwnDate = item.expiry?.date != nil && item.kindRawValue != "certificate"
            if case .loaded(let detail)? = environment.store.details[id] {
                hasOwnDate = detail.fields.contains("expires_at")
            }
            return .itemExpiry(item, hasOwnDate: hasOwnDate)
        case .linkItem(let id):
            guard let item = item(id, in: environment),
                  case .loaded(let detail)? = environment.store.details[id] else { return .nothing }
            return .linkItem(item, fields: detail.fields.filter { $0 != "expires_at" })
        case .importSecrets(let path, let environmentID, let folderID):
            guard let found = projects.environment(environmentID) else { return .nothing }
            let folder = found.environment.folders.first { $0.id == folderID }
            // Without its folder the import would go to another place.
            guard folderID == nil || folder != nil else { return .nothing }
            return .importSecrets(path: path, found.project, found.environment, folder)
        case .timeline(let environmentID, let folderID):
            guard let found = projects.environment(environmentID) else { return .nothing }
            let folder = found.environment.folders.first { $0.id == folderID }
            // Without its folder this would be the timeline of another place.
            guard folderID == nil || folder != nil else { return .nothing }
            return .timeline(found.project, found.environment, folder)
        case .compare(let id):
            guard let found = projects.environment(id),
                  found.project.listedEnvironments.contains(where: { $0.id != id }) else { return .nothing }
            return .compare(found.project, found.environment)
        }
    }

    private static func item(_ id: VaultItem.ID, in environment: AppEnvironment) -> VaultItem? {
        environment.store.items.first { $0.id == id }
    }

    /// Why the access sheet can only override: a request waits already, or nobody could answer one.
    private static func requestBlock(for context: SecretContext, in projects: ProjectStore) -> String? {
        switch projects.readAccess(to: context.ref) {
        case .requested(let request):
            guard let asked = request.createdAt else { return "Your request is still waiting." }
            return "Your request from \(VaultFormat.moment(asked, now: Date())) is still waiting."
        case .none(alone: true):
            return "\(context.project.name.display) has no other member who could approve a request."
        case .open, .checking, .unknown, .none, .granted:
            return nil
        }
    }

    private static func secret(_ ref: SecretRef, in projects: ProjectStore) -> SecretContext? {
        guard let found = projects.environment(ref.environmentID),
              let secret = projects.contents[ref.environmentID]?.secrets.first(where: { $0.id == ref.secret })
        else { return nil }
        return SecretContext(project: found.project, environment: found.environment, secret: secret)
    }

    /// New Credential opens on the kind of the selected section. The kind of a newer CLI can't be created.
    private static func credentialKind(in environment: AppEnvironment) -> CredentialKind {
        if case .kind(let rawValue) = environment.browser.section, let kind = CredentialKind(rawValue: rawValue) {
            return kind
        }
        return .api
    }
}

/// From macOS 15 a sheet is as wide as the system's forms unless it is told to fit its content.
/// With the fixed frame on the content, a fitted sheet has that size and can't be resized.
private struct FittedSheet: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content.presentationSizing(.fitted)
        } else {
            content
        }
    }
}
