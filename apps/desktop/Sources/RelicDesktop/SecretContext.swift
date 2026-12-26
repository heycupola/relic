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

    /// Why "Show" and "Copy" aren't offered. Nil when they are.
    var valueBarrier: ValueBarrier? {
        ValueBarrier(environment)
    }
}

/// What keeps every value of an environment from being shown or copied.
enum ValueBarrier: Equatable {
    case protected
    case noDeviceAuthentication

    init?(_ environment: ProjectEnvironment) {
        if environment.isProtected == true {
            self = .protected
        } else if !LocalAuthenticator.isAvailable {
            self = .noDeviceAuthentication
        } else {
            return nil
        }
    }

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
