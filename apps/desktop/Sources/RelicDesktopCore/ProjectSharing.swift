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

    public struct ServiceAccounts: Equatable, Sendable {
        public internal(set) var state: LoadState = .idle
        public internal(set) var isRefreshing = false
        public internal(set) var accounts: [ServiceAccount] = []
        /// Rows the app couldn't read.
        public internal(set) var omitted = 0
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
