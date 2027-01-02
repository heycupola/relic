import RelicDesktopCore
import SwiftUI

/// Tries a recovery code against the account, without using it up: whoever finds an old note can
/// tell whether it still works. The field is empty from the press on, as with a master password.
struct CheckRecoveryCodeSheet: View {
    static let size = CGSize(width: 480, height: 208)

    let environment: AppEnvironment

    @State private var typed = ""
    @State private var failure: String?
    @State private var isRunning = false
    @FocusState private var isFocused: Bool

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Check Recovery Code"),
            slot: failure.map(SheetSlot.error) ?? .note("The code still works afterwards."),
            action: SheetAction(
                title: "Check", isEnabled: !typed.isEmpty && !environment.recovery.isChanging, isBusy: isRunning,
                busyShape: .lock, busyLabel: "Checking", perform: check
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            SecureField("Recovery code", text: $typed)
                .focused($isFocused)
        }
        // The answer would find no sheet to say it in.
        .interactiveDismissDisabled(isRunning)
        .onAppear { isFocused = true }
        .onDisappear { typed = "" }
        .onChange(of: typed) { _, typed in
            if !typed.isEmpty { failure = nil }
        }
        .onChange(of: environment.store.lockCount) { typed = "" }
    }

    private func check() {
        guard !typed.isEmpty, !isRunning else { return }
        let code = SecretValue(typed)
        typed = ""
        isRunning = true
        failure = nil
        let recovery = environment.recovery
        Task {
            // It changes nothing, so an answer that never came is a failure like any other.
            switch await environment.actions.look({ try await recovery.check(code) }) {
            case .success?:
                environment.router.closeSheet()
                environment.feedback.showToast("This recovery code works")
            case .failure(let error)?:
                isRunning = false
                failure = ErrorText.repeatable(error)
                isFocused = true
            case nil:
                isRunning = false
            }
        }
    }
}
