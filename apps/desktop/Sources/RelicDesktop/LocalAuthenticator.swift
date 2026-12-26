import Foundation
import LocalAuthentication
import RelicDesktopCore

/// Asks for Touch ID or the login password: before the lists unlock, and before every stored
/// value is shown or copied. Each prompt gets a context of its own, so an earlier answer is never
/// used again. This is a UI gate only: the app holds no keys, so it complements rather than
/// replaces the CLI's own protection.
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

    /// Whether this Mac has Touch ID or a login password to ask for. Views ask on every draw, so
    /// one answer stands for a few seconds. The prompt itself always asks the system again.
    static var isAvailable: Bool {
        Availability.shared.value()
    }
}

private final class Availability: @unchecked Sendable {
    static let shared = Availability()
    private static let lifetime: TimeInterval = 5

    private let lock = NSLock()
    private var answer: (value: Bool, uptime: TimeInterval)?

    func value() -> Bool {
        lock.withLock {
            let uptime = ProcessInfo.processInfo.systemUptime
            if let answer, uptime - answer.uptime < Self.lifetime { return answer.value }
            let value = LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
            answer = (value, uptime)
            return value
        }
    }
}
