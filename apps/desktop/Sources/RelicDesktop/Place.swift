import Foundation
import RelicDesktopCore

/// What the sidebar selects.
enum Place: Hashable {
    case vault(VaultSection)
    case project(Project.ID)
    case environment(ProjectEnvironment.ID)
    case folder(ProjectFolder.ID, in: ProjectEnvironment.ID)
    /// The row that stands for the projects while they can't be listed.
    case projectsFailed

    var isVault: Bool {
        if case .vault = self { true } else { false }
    }
}

/// What a project's own list selects.
enum ProjectPart: Hashable {
    case general
    case collaborators
    case serviceAccounts
    case environment(ProjectEnvironment.ID)
}

extension Project {
    /// The environments that have rows of their own. Nothing inside an archived project can be
    /// listed, and a project whose environments didn't load has none to show.
    var listedEnvironments: [ProjectEnvironment] {
        isArchived || loadError != nil ? [] : environments
    }

    /// Whether the project's list has "Collaborators" and "Service Accounts". They are for the
    /// person who decides who else reads the project, while the project can be listed.
    var listsAccessPages: Bool {
        manages && !isArchived && loadError == nil
    }
}

/// The form a place has in preferences: the app's own words and IDs, never a name.
/// `VaultSection` is Core's and isn't `Codable`, and the kind of a newer CLI is text that the CLI
/// printed, so a place is written by hand and such a kind isn't written at all.
extension Place {
    private static let savedKinds: Set<String> = [
        "api", "login", "secret", "database", "ssh", "certificate", "file", "note",
    ]

    var savedValue: String? {
        switch self {
        case .vault(.all): "vault:all"
        case .vault(.review): "vault:review"
        case .vault(.kind(let kind)): Self.savedKinds.contains(kind) ? "vault:kind:\(kind)" : nil
        case .project(let id): "project:\(id)"
        case .environment(let id): "environment:\(id)"
        case .folder(let id, let environmentID): "folder:\(environmentID):\(id)"
        case .projectsFailed: nil
        }
    }

    init?(savedValue: String) {
        let parts = savedValue.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        switch parts.first {
        case "vault" where parts == ["vault", "all"]:
            self = .vault(.all)
        case "vault" where parts == ["vault", "review"]:
            self = .vault(.review)
        case "vault" where parts.count == 3 && parts[1] == "kind" && Self.savedKinds.contains(parts[2]):
            self = .vault(.kind(parts[2]))
        case "project" where parts.count == 2 && VaultListDecoder.isReference(parts[1]):
            self = .project(parts[1])
        case "environment" where parts.count == 2 && VaultListDecoder.isReference(parts[1]):
            self = .environment(parts[1])
        case "folder" where parts.count == 3 && parts[1...].allSatisfy(VaultListDecoder.isReference):
            self = .folder(parts[2], in: parts[1])
        default:
            return nil
        }
    }
}
