import Foundation
import RelicDesktopCore

/// A secret with where it is, as the detail pane, the menus and the actions need it.
struct SecretContext: Equatable {
    let project: Project
    let environment: ProjectEnvironment
    let secret: ProjectSecret

    var ref: SecretRef {
        SecretRef(environmentID: environment.id, secret: secret.id)
    }

    /// "production", or "production/payments" for a secret in a folder.
    var place: String {
        secret.folder.map { "\(environment.name.display)/\($0.display)" } ?? environment.name.display
    }

    /// Why this Mac can't show or copy any value. Nil when it can. Whether the person may read
    /// this secret is another question: `ProjectStore.readAccess` answers it.
    var valueBarrier: ValueBarrier? {
        LocalAuthenticator.isAvailable ? nil : .noDeviceAuthentication
    }
}

/// What keeps every value of an environment from being shown or copied.
enum ValueBarrier: Equatable {
    /// On a CLI that doesn't report protection, and so has no requests and no grants.
    case protected
    case noDeviceAuthentication

    /// The sentence that stands in the Value well, and in the tooltip of a disabled "Show Value".
    func sentence(environment: String) -> String {
        switch self {
        case .protected:
            "\(environment) is protected. Its values can’t be shown here."
        case .noDeviceAuthentication:
            "This Mac has no Touch ID and no login password, so values can’t be shown or copied. "
                + "Set a login password in System Settings."
        }
    }
}
