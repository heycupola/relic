import RelicDesktopCore
import SwiftUI

/// Changes the master password. The three fields hold what is typed only until "Change" is
/// pressed. From then on the passwords are `SecretValue`s on their way to the CLI, and the
/// fields are empty whatever the CLI answers. There is no control that shows what was typed.
struct ChangePasswordSheet: View {
    static let size = CGSize(width: 480, height: 280)

    /// What the CLI enforces, said before the first attempt. The app doesn't check it.
    static let passwordRule = "Use at least 8 characters with upper and lower case, a number and a symbol."

    /// For an answer that never came. The lists are no help here: they look the same with
    /// either password.
    private static let unconfirmed = Notice(
        title: "Check your master password",
        message: "The Relic CLI didn’t confirm the change. If the next unlock refuses your old password, use the new one."
    )

    private enum Field {
        case current
        case new
        case confirm
    }

    let environment: AppEnvironment

    @State private var current = ""
    @State private var new = ""
    @State private var confirm = ""
    @State private var failure: String? = nil
    @State private var isRunning = false
    @FocusState private var focus: Field?

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Change Master Password"),
            slot: slot,
            action: SheetAction(
                title: "Change",
                isEnabled: canChange && environment.isSessionFree,
                isBusy: isRunning,
                busyShape: .lock,
                busyLabel: "Changing",
                perform: change
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            SecureField("Current", text: $current)
                .focused($focus, equals: .current)
            SecureField("New", text: $new)
                .focused($focus, equals: .new)
            SecureField("Confirm", text: $confirm)
                .focused($focus, equals: .confirm)
        }
        .onAppear { focus = .current }
        .onDisappear(perform: wipe)
        .onChange(of: current) { _, typed in draftDidChange(typed) }
        .onChange(of: new) { _, typed in draftDidChange(typed) }
        .onChange(of: confirm) { _, typed in draftDidChange(typed) }
        .onChange(of: environment.store.lockCount) { wipe() }
    }

    // MARK: Slot

    /// All that the app can know itself. The CLI checks the current password and the rule.
    private var canChange: Bool {
        !current.isEmpty && !new.isEmpty && new == confirm
    }

    private var slot: SheetSlot {
        if !confirm.isEmpty, confirm != new {
            return .error("The new password and its confirmation don’t match.")
        }
        if let failure { return .error(failure) }
        return .note("\(Self.passwordRule)\nYour private key is encrypted again on this Mac. Other devices ask for the new password.")
    }

    /// The first character after a failure brings back what the slot said before. The press
    /// empties the fields and says nothing by that.
    private func draftDidChange(_ typed: String) {
        if !typed.isEmpty { failure = nil }
    }

    private func wipe() {
        current = ""
        new = ""
        confirm = ""
    }

    // MARK: Actions

    private func change() {
        guard canChange, !isRunning, environment.isSessionFree else { return }
        let old = SecretValue(current)
        let wanted = SecretValue(new)
        wipe()
        isRunning = true
        failure = nil
        let store = environment.store
        Task {
            let result = await environment.actions.submit(ifUnknown: Self.unconfirmed) {
                try await store.changeMasterPassword(from: old, to: wanted)
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast("Master password changed")
            case .failed(let error):
                isRunning = false
                failure = error == .typedPasswordIncorrect ? "The current password is incorrect." : error.brief
                focus = .current
            case .dropped:
                isRunning = false
            }
        }
    }
}
