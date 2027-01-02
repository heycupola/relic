import RelicDesktopCore
import SwiftUI

/// The row of "Create your master password": the password twice and "Create". As in
/// `UnlockControls`, both fields are empty from the press on, whatever the CLI answers. The CLI
/// enforces the rule. The app only checks that the two are the same.
struct CreatePasswordControls: View {
    private enum Field {
        case password
        case again
    }

    private static let mismatch = "The passwords don’t match."

    let environment: AppEnvironment
    let failure: String?

    @State private var password = ""
    @State private var again = ""
    /// From the press until the CLI has refused. When it worked, the lists take the stack's place.
    @State private var isRunning = false
    @FocusState private var focus: Field?

    private var store: VaultStore { environment.store }

    var body: some View {
        StackControls(line: line, isRow: true) {
            HStack(spacing: 8) {
                SecureField("Master password", text: $password, prompt: Text("Master password"))
                    .textFieldStyle(.roundedBorder)
                    .labelsHidden()
                    .focused($focus, equals: .password)
                    .onSubmit(create)
                    .disabled(isRunning)
                SecureField("Again", text: $again, prompt: Text("Again"))
                    .textFieldStyle(.roundedBorder)
                    .labelsHidden()
                    .focused($focus, equals: .again)
                    .onSubmit(create)
                    .disabled(isRunning)
                    .accessibilityLabel("Master password again")
                // Not disabled while it runs: the dots are white, for the violet button.
                Button(action: create) {
                    BusyLabel(title: "Create", isBusy: isRunning, shape: .lock, size: 14, busyLabel: "Creating")
                        .frame(minWidth: RelicTheme.largeButtonLabelWidth(64))
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .keyboardShortcut(.defaultAction)
                .disabled(!canCreate && !isRunning)
            }
        }
        .onAppear { focus = .password }
        .onChange(of: password) { _, typed in draftDidChange(typed) }
        .onChange(of: again) { _, typed in draftDidChange(typed) }
        .onChange(of: isMismatch) { _, isMismatch in
            if isMismatch { Announcer.announce(Self.mismatch) }
        }
        .onChange(of: store.lockCount) {
            password = ""
            again = ""
            isRunning = false
            focus = .password
        }
    }

    private var isMismatch: Bool {
        !again.isEmpty && again != password
    }

    private var canCreate: Bool {
        !password.isEmpty && password == again
    }

    /// The rule stands here before the first attempt, so that nobody learns it from a refusal.
    private var line: StackLine {
        if isMismatch { return .failure(Self.mismatch) }
        if let failure { return .failure(failure) }
        return .note(ChangePasswordSheet.passwordRule)
    }

    /// The first character after a failure. The press empties the fields and says nothing by that.
    private func draftDidChange(_ typed: String) {
        if !typed.isEmpty { environment.feedback.closeStackFailure() }
    }

    /// Return in a field and the default button can both get here for one key press.
    private func create() {
        guard canCreate, !isRunning else { return }
        let typed = SecretValue(password)
        password = ""
        again = ""
        isRunning = true
        environment.feedback.closeStackFailure()
        Task {
            do {
                // The store loads the list itself, and the dots stay until it shows.
                try await store.createMasterPassword(typed)
                // Without a recovery code nobody can help a person who forgets the password.
                await environment.offerRecoveryCode()
            } catch {
                isRunning = false
                let error = error as? VaultError ?? .outcomeUnknown
                // A lock has taken the form away, an error about the session has changed the stack, and
                // lists that loaded after a missing answer say that the keys exist.
                guard error != .locked, !error.isAboutSession, !environment.showsLists else { return }
                environment.feedback.showStackFailure(ErrorText.repeatable(error))
                focus = .password
            }
        }
    }
}
