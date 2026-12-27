import RelicDesktopCore
import SwiftUI

/// The row of "The CLI is locked": the master password and "Unlock". The field holds the
/// password only until the button is pressed. From then on it is a `SecretValue` on its way to
/// the CLI, and the field is empty whatever the CLI answers. There is no control that shows it.
struct UnlockControls: View {
    let environment: AppEnvironment
    /// The app's own sentence on why the CLI has no password, when it knows. It stands in the
    /// line's place until a failure replaces it.
    let note: String?
    let failure: String?

    @State private var password = ""
    /// From the press until the CLI has refused, or until the lists of an unlocked CLI show.
    @State private var isRunning = false
    @FocusState private var isFocused: Bool

    private var store: VaultStore { environment.store }

    var body: some View {
        StackControls(line: failure.map(StackLine.failure) ?? note.map(StackLine.note), isRow: true) {
            HStack(spacing: 8) {
                SecureField("Master password", text: $password, prompt: Text("Master password"))
                    .textFieldStyle(.roundedBorder)
                    .labelsHidden()
                    .focused($isFocused)
                    .onSubmit(unlock)
                    .disabled(isRunning)
                // Not disabled while it runs: the dots are white, for the violet button.
                Button(action: unlock) {
                    BusyLabel(title: "Unlock", isBusy: isRunning, shape: .lock, size: 14, busyLabel: "Unlocking")
                        .frame(minWidth: RelicTheme.largeButtonLabelWidth(64))
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .keyboardShortcut(.defaultAction)
                .disabled(password.isEmpty && !isRunning)
            }
        }
        .onAppear { isFocused = true }
        .onChange(of: password) { _, typed in
            // The first character after a failure. The press empties the field and says nothing by that.
            if !typed.isEmpty { environment.feedback.closeStackFailure() }
        }
        .onChange(of: store.lockCount) {
            // The session ended and the form stayed: the CLI answered the password with another error
            // about the session.
            password = ""
            isRunning = false
            isFocused = true
        }
    }

    /// Return in the field and the default button can both get here for one key press.
    private func unlock() {
        guard !password.isEmpty, !isRunning else { return }
        let typed = SecretValue(password)
        password = ""
        isRunning = true
        environment.feedback.closeStackFailure()
        Task {
            do {
                try await store.unlockCLI(with: typed)
                // The dots stay until the lists are there.
                environment.reload()
            } catch {
                isRunning = false
                let error = error as? VaultError ?? .outcomeUnknown
                // A lock has taken the form away. An error about the session has changed the stack,
                // and the stack says it.
                guard error != .locked, !error.isAboutSession else { return }
                environment.feedback.showStackFailure(ErrorText.repeatable(error))
                isFocused = true
            }
        }
    }
}
