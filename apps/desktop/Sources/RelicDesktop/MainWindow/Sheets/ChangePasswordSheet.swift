import RelicDesktopCore
import SwiftUI

/// Changes the master password: with the old one, or without it. This Mac can set a new one with
/// the key that the CLI has on it, after Touch ID or the login password, and so can the recovery
/// code. The fields hold what is typed only until the button is pressed. From then on it is
/// `SecretValue`s on their way to the CLI, and the fields are empty whatever the CLI answers.
/// There is no control that shows what was typed.
struct ChangePasswordSheet: View {
    static let size = CGSize(width: 480, height: 316)

    /// What the CLI enforces, said before the first attempt. The app doesn't check it.
    static let passwordRule = "Use at least 8 characters with upper and lower case, a number and a symbol."

    /// For an answer that never came. The lists are no help here: they look the same with
    /// either password.
    private static let unconfirmed = Notice(
        title: "Check your master password",
        message: "The Relic CLI didn’t confirm the change. If the next unlock refuses your old password, use the new one."
    )

    /// What proves that the account is the person's.
    enum Way: Hashable {
        case currentPassword
        case thisMac
        case recoveryCode
    }

    private enum Field {
        /// The current password or the recovery code.
        case proof
        case new
        case confirm
    }

    let environment: AppEnvironment

    @State private var way: Way
    @State private var proof = ""
    @State private var new = ""
    @State private var confirm = ""
    @State private var failure: String?
    @State private var isRunning = false
    @FocusState private var focus: Field?

    init(environment: AppEnvironment, way: Way) {
        self.environment = environment
        _way = State(initialValue: way)
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Change Master Password"),
            accessory: AnyView(wayPicker),
            slot: slot,
            action: action,
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            proofRow
            SecureField("New", text: $new)
                .focused($focus, equals: .new)
            SecureField("Confirm", text: $confirm)
                .focused($focus, equals: .confirm)
        }
        // A new password that was sent has to be answered. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
        .onAppear { focus = firstField }
        .onDisappear(perform: wipe)
        .onChange(of: way) {
            proof = ""
            failure = nil
            focus = firstField
        }
        .onChange(of: proof) { _, typed in draftDidChange(typed) }
        .onChange(of: new) { _, typed in draftDidChange(typed) }
        .onChange(of: confirm) { _, typed in draftDidChange(typed) }
        .onChange(of: environment.store.lockCount) { wipe() }
    }

    // MARK: Rows

    private var wayPicker: some View {
        Picker("Confirm with", selection: $way) {
            Text("Current Password").tag(Way.currentPassword)
            Text("This Mac").tag(Way.thisMac)
            Text("Recovery Code").tag(Way.recoveryCode)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .fixedSize()
        .frame(maxWidth: .infinity)
    }

    /// There for every way, so that the two rows under it stay where they are.
    @ViewBuilder
    private var proofRow: some View {
        switch way {
        case .currentPassword:
            SecureField("Current", text: $proof)
                .focused($focus, equals: .proof)
        case .thisMac:
            SecureField("Current", text: .constant(""), prompt: Text("Not needed"))
                .disabled(true)
        case .recoveryCode:
            SecureField("Recovery code", text: $proof)
                .focused($focus, equals: .proof)
        }
    }

    private var firstField: Field {
        way == .thisMac ? .new : .proof
    }

    // MARK: Slot and button

    /// All that the app can know itself. The CLI checks the proof and the rule.
    private var canChange: Bool {
        (way == .thisMac || !proof.isEmpty) && !new.isEmpty && new == confirm
    }

    private var slot: SheetSlot {
        if !confirm.isEmpty, confirm != new {
            return .error("The new password and its confirmation don’t match.")
        }
        if let failure { return .error(failure) }
        let first = switch way {
        case .currentPassword: "Your private key is encrypted again on this Mac."
        case .thisMac: "This Mac can open your keys, so Touch ID or your login password is enough."
        case .recoveryCode: "Your recovery code stays valid."
        }
        return .note("\(Self.passwordRule)\n\(first) Other devices may ask for the new password.")
    }

    private var action: SheetAction {
        let dots = GuardedDots(environment.store.guarded, command: .lock, label: "Changing")
        return SheetAction(
            title: "Change",
            isEnabled: canChange && environment.isSessionFree,
            isBusy: isRunning,
            busyShape: dots.shape,
            busyLabel: dots.label,
            perform: change
        )
    }

    /// The first character after a failure brings back what the slot said before. The press
    /// empties the fields and says nothing by that.
    private func draftDidChange(_ typed: String) {
        if !typed.isEmpty { failure = nil }
    }

    private func wipe() {
        proof = ""
        new = ""
        confirm = ""
    }

    // MARK: Actions

    private func change() {
        guard canChange, !isRunning, environment.isSessionFree else { return }
        let way = way
        let typed = SecretValue(proof)
        let wanted = SecretValue(new)
        // A cancelled question gives the two new fields back their text: nothing was sent.
        let draft = (new: new, confirm: confirm)
        wipe()
        isRunning = true
        failure = nil
        let store = environment.store
        Task {
            let result = await environment.actions.submit(ifUnknown: Self.unconfirmed) { () -> Void in
                switch way {
                case .currentPassword: try await store.changeMasterPassword(from: typed, to: wanted)
                case .thisMac: try await store.resetMasterPassword(to: wanted)
                case .recoveryCode: try await store.resetMasterPassword(to: wanted, recoveryCode: typed)
                }
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast("Master password changed")
            case .failed(.authenticationCancelled):
                isRunning = false
                new = draft.new
                confirm = draft.confirm
            case .failed(let error):
                isRunning = false
                failure = error == .typedPasswordIncorrect ? "The current password is incorrect." : error.brief
                focus = firstField
            case .dropped:
                isRunning = false
            }
        }
    }
}
