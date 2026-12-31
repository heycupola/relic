import Foundation
import RelicDesktopCore

/// The recovery code outside of its sheets: the file and the page that a new one goes to, and its
/// removal, which asks in an alert.
extension ProjectActions {
    /// Asks where to, over the sheet that shows the code. `then` gets the file's name, or why there is no
    /// file. It isn't called after "Cancel" or a lock.
    func saveRecoveryCode(_ code: SecretValue, then: @escaping @MainActor (Result<String, VaultError>) -> Void) {
        let lockCount = vault.lockCount
        vault.noteActivity()
        panels.chooseTextTarget(
            name: RecoverySheetText.suggestedFileName,
            message: "The file holds the code in plain text. Only your account on this Mac can read it."
        ) { [weak self] path in
            guard let self, let path, vault.lockCount == lockCount else { return }
            vault.noteActivity()
            do throws(VaultError) {
                try RecoverySheetText.save(recoverySheet(code), to: path)
                then(.success((path as NSString).lastPathComponent))
            } catch {
                then(.failure(error))
            }
        }
    }

    func printRecoveryCode(_ code: SecretValue) {
        vault.noteActivity()
        panels.printText(recoverySheet(code), title: RecoverySheetText.title)
    }

    private func recoverySheet(_ code: SecretValue) -> String {
        RecoverySheetText.make(code: code, email: store.account?.email, createdOn: VaultFormat.longDay(Date()))
    }

    // MARK: Remove

    func askToRemoveRecoveryCode() {
        router.ask(WindowAlert(
            title: "Remove your recovery code?",
            message: "The code stops working everywhere. If you then forget your master password and have no other way in, nobody can recover your secrets.",
            confirmation: .init(title: "Remove", isDestructive: true, action: .removeRecoveryCode)
        ))
    }

    /// The store asks for Touch ID or the login password before it runs the command.
    func removeRecoveryCode() async {
        feedback.closeNotice()
        let lockCount = vault.lockCount
        do {
            try await recovery.removeCode()
            guard vault.lockCount == lockCount else { return }
            feedback.showToast("Recovery code removed")
        } catch {
            let error = error as? VaultError ?? .outcomeUnknown
            guard vault.lockCount == lockCount, error != .locked, error != .authenticationCancelled else { return }
            feedback.show(Notice(
                title: "Your recovery code wasn’t removed", error: error,
                message: error == .reviewChanged ? "Your recovery code was replaced elsewhere. Look at it in Settings and try again." : nil
            ))
        }
    }
}
