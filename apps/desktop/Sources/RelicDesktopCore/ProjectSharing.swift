import Foundation

/// The people, the access and the service accounts of projects, as the pages show them.
extension ProjectStore {
    /// Who can read a project. `ready` only when every call of the page is back.
    public struct People: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        /// By name, then by email. The owner isn't in it.
        public internal(set) var collaborators: [Collaborator] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
        /// Members of the organization without a copy of the project key.
        public internal(set) var waiting: [WaitingMember] = []
        /// Set when `waiting` didn't load. The list of collaborators is usable without it.
        public internal(set) var waitingFailure: VaultError?
        public internal(set) var pendingRotation: PendingRotation?
        public internal(set) var rotationFailure: VaultError?
        /// What the plan includes. Nil for an organization's project, and when the CLI can't tell.
        public internal(set) var seats: PlanLimits.Count?
    }

    public struct Access: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        /// What waits and what is granted, without what has ended.
        public internal(set) var requests: [AccessRequest] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
    }

    /// The emails that may find this account. Not about a project.
    public struct AllowedEmails: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        public internal(set) var emails: [AllowedEmail] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
    }

    /// The environment shares of the account. Not about a project: the CLI names no project ID.
    public struct EnvironmentShares: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        /// The fingerprint of the person's own key. Nil until the list is here.
        public internal(set) var ownKey: String?
        public internal(set) var received: [EnvironmentShare] = []
        public internal(set) var sent: [EnvironmentShare] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
    }

    public struct ServiceAccounts: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        public internal(set) var accounts: [ServiceAccount] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
    }

    /// The person's own previews in one project.
    public struct Previews: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        /// By name. The time of one can run out while it is here.
        public internal(set) var previews: [Preview] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0

        /// What counts for a taken name and for the most that a project can have.
        public func active(at time: Date) -> [Preview] {
            previews.filter { $0.expiresAt > time }
        }
    }

    /// What adding a person gives, and to whom. Only `reviewCollaborator` makes one. The text is safe to show.
    public struct CollaboratorReview: Equatable, Sendable {
        public let projectID: Project.ID
        public let email: String
        /// Nil for a personal project.
        public let role: CollaboratorRole?
        /// Of the key that gets the project key. Nil when the CLI has no review.
        public let keyFingerprint: String?
        /// What every member of the project's organization has in the project, whatever `role` says. Nil
        /// for a personal project, and when the CLI has no review.
        public let organizationAccess: OrganizationAccess?

        /// As it was sent, which the run has to repeat.
        let sentEmail: String
        let action: ConsentAction?
        /// The store's generation when it was made.
        let generation: Int

        init(projectID: Project.ID, sentEmail: String, role: CollaboratorRole?, reviewed: ConsentAction.MemberAdd?,
             generation: Int) {
            self.projectID = projectID
            // The CLI finds an account by the address in lowercase too, and names the form that it found.
            self.email = CLIDocument.label(reviewed?.email ?? sentEmail)
            self.role = role
            self.keyFingerprint = reviewed.map { CLIDocument.label($0.recipientKeyFingerprint) }
            self.organizationAccess = reviewed?.organizationAccess
            self.sentEmail = sentEmail
            self.action = reviewed.map(ConsentAction.memberAdd)
            self.generation = generation
        }

        var reviewed: ConsentAction.MemberAdd? {
            if case .memberAdd(let member)? = action { member } else { nil }
        }
    }

    /// What approving one request gives, to whom and for how long, as its review prints it. Only
    /// `reviewAccess` makes one. The text is safe to show.
    public struct AccessApproval: Equatable, Sendable {
        public let requestID: AccessRequest.ID
        /// False for somebody outside of the project, who gets the values and never the project key.
        public let isFromMember: Bool
        public let project: String
        public let environment: String
        /// Nil for the root.
        public let folder: String?
        public let requesterEmail: String
        public let requesterName: String?
        public let keys: [String]
        public let allKeys: Bool
        public let duration: TimeInterval
        public let reason: String?
        public let keyFingerprint: String

        let request: ConsentAction.AccessApprove
        /// The one that was asked for. The run has to repeat it.
        let sentDuration: AccessDuration?
        /// The store's generation when it was made.
        let generation: Int

        init(_ request: ConsentAction.AccessApprove, for duration: AccessDuration?, generation: Int) {
            requestID = request.requestId
            isFromMember = request.requestKind == .protectedRead
            project = ListedName(request.projectName).display
            environment = ListedName(request.environment).display
            folder = request.folder.map { ListedName($0).display }
            requesterEmail = CLIDocument.label(request.requesterEmail)
            requesterName = request.requesterName.flatMap(CLIDocument.visibleLabel)
            keys = request.keys.map { ListedName($0).display }
            allKeys = request.allKeys
            self.duration = TimeInterval(request.durationMs) / 1000
            reason = request.reason.flatMap(CLIDocument.visibleLabel)
            keyFingerprint = CLIDocument.label(request.recipientKeyFingerprint)
            self.request = request
            sentDuration = duration
            self.generation = generation
        }

        public static func == (left: AccessApproval, right: AccessApproval) -> Bool {
            ConsentAction.accessApprove(left.request) == .accessApprove(right.request)
                && left.sentDuration == right.sentDuration && left.generation == right.generation
        }
    }

    /// What a share or a refresh hands over, and to whom. Only `reviewEnvironmentShare` and `reviewRefresh` make
    /// one. The text is safe to show, and nothing in it is a value.
    public struct EnvironmentShareReview: Equatable, Sendable {
        public let project: String
        public let environment: String
        public let email: String
        /// Of the key that the values are encrypted for.
        public let keyFingerprint: String
        public let secretCount: Int
        /// The folders that have some of the secrets.
        public let folderCount: Int

        /// `.environmentShare` or `.environmentRefresh`, so that a review of one can't run the other.
        let action: ConsentAction
        /// As it was sent, which the run has to repeat. Nil for a refresh.
        let sentEmail: String?
        /// The store's generation when it was made.
        let generation: Int

        /// `sentEmail` is nil for a refresh.
        init(_ share: ConsentAction.EnvironmentShare, sentEmail: String?, generation: Int) {
            project = ListedName(share.projectName).display
            environment = ListedName(share.environment).display
            email = CLIDocument.label(share.recipientEmail)
            keyFingerprint = CLIDocument.label(share.recipientFingerprint)
            secretCount = share.entries.count
            folderCount = Set(share.entries.compactMap { $0.folder.map { Data($0.utf8) } }).count
            action = sentEmail == nil ? .environmentRefresh(share) : .environmentShare(share)
            self.sentEmail = sentEmail
            self.generation = generation
        }
    }

    /// A change that ran while the app was locked and that the lists say didn't happen.
    public enum UnfinishedChange: Equatable, Sendable {
        case removal(Collaborator, Project.ID)
        case rotation(Project.ID)
    }

    /// What `loadPeople` gets back. A failure of the list itself is thrown instead.
    struct LoadedPeople: Sendable {
        var list: CollaboratorList
        var waiting: Result<[WaitingMember], VaultError> = .success([])
        var rotation: Result<PendingRotation?, VaultError> = .success(nil)
        var limits: Result<PlanLimits, VaultError>?

        /// One of the calls that found out that the session ended.
        var sessionFailure: VaultError? {
            [waiting.failure, rotation.failure, limits?.failure].compactMap { $0 }.first(where: \.isAboutSession)
        }

        static func load(_ project: Project, with client: any ProjectClient) async throws -> LoadedPeople {
            let id = project.id
            async let list = client.collaborators(ofProject: id)
            guard let organization = project.organization else {
                async let limits = Self.result { try await client.limits(forProject: id) }
                return LoadedPeople(list: try await list, limits: await limits)
            }
            async let waiting = Self.result {
                try await client.waitingMembers(ofOrganization: organization.id).filter { $0.projectID == id }
            }
            async let rotation = Self.result { try await client.pendingRotations().first { $0.projectID == id } }
            return LoadedPeople(list: try await list, waiting: await waiting, rotation: await rotation)
        }

        static func result<Output: Sendable>(
            _ load: @Sendable () async throws -> Output
        ) async -> Result<Output, VaultError> {
            do {
                return .success(try await load())
            } catch {
                return .failure(VaultStore.vaultError(from: error))
            }
        }
    }
}

extension Result where Failure == VaultError {
    var failure: VaultError? {
        if case .failure(let error) = self { error } else { nil }
    }

    var value: Success? {
        if case .success(let value) = self { value } else { nil }
    }
}
