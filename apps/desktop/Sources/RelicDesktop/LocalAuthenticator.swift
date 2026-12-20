import LocalAuthentication
import RelicDesktopCore

/// Gates the metadata list behind Touch ID or the login password. This is a UI gate only:
/// the app holds no keys, so it complements rather than replaces the CLI's own protection.
struct LocalAuthenticator: UserAuthenticating {
    func authenticate(reason: String) async throws {
        let context = LAContext()
        context.touchIDAuthenticationAllowableReuseDuration = 0
        var policyError: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
            throw VaultError.authenticationUnavailable
        }
        do {
            _ = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch let error as LAError {
            switch error.code {
            case .userCancel, .appCancel, .systemCancel, .userFallback:
                throw VaultError.authenticationCancelled
            case .passcodeNotSet, .biometryNotAvailable, .notInteractive:
                throw VaultError.authenticationUnavailable
            default:
                throw VaultError.authenticationFailed
            }
        } catch {
            throw VaultError.authenticationFailed
        }
    }

    static var isAvailable: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }
}
