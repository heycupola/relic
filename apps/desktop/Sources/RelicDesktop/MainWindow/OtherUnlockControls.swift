import AppKit
import RelicDesktopCore
import SwiftUI

/// A code that the person compares or types elsewhere, in a box of the path field's shape, with dots while
/// somebody has to answer. It can be selected, and nothing can be typed.
struct CodeWell: View {
    let code: String
    var fontSize: CGFloat = 15
    /// What VoiceOver calls it.
    let label: String
    let waitingFor: String

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        HStack(spacing: 8) {
            Text(verbatim: code)
                .font(.system(size: fontSize, weight: .semibold, design: .monospaced))
                .tracking(1)
                .lineLimit(1)
                .textSelection(.enabled)
            Spacer(minLength: 0)
            DotSpinner(shape: .atom, size: 14, label: waitingFor)
                .foregroundStyle(.secondary)
        }
        .padding(.leading, 10)
        .padding(.trailing, 9)
        .frame(height: 28)
        .background(colorScheme == .dark ? Color.white.opacity(0.08) : Color(nsColor: .textBackgroundColor))
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: SignInControls.spelled(code)))
    }
}

/// The row of "The CLI is locked" while another device or the browser is asked: dots, then the code with two
/// buttons, then dots until the lists show. The key comes to the CLI, encrypted for this Mac. The app has the
/// code and the page, and neither is a secret.
struct DeviceUnlockControls: View {
    let environment: AppEnvironment

    private var store: VaultStore { environment.store }

    var body: some View {
        switch store.deviceUnlock {
        case .waiting(let code):
            StackControls(line: nil, isRow: true) {
                HStack(spacing: 8) {
                    CodeWell(
                        code: code.userCode, fontSize: 18, label: "Code for the other device",
                        waitingFor: "Waiting for the other device"
                    )
                    // The store opened the page once, when the code arrived.
                    Button("Open Page") { store.openPage(code.page) }
                    Button("Cancel") { store.cancelDeviceUnlock() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        case .finishing:
            StackControls(line: nil) {
                DotSpinner(shape: .bits, size: 30, label: "Unlocking")
                    .foregroundStyle(.secondary)
            }
        case .idle, .starting, .failed:
            StackControls(line: nil) {
                DotSpinner(shape: .bits, size: 30, label: "Getting a code")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    // Where it is when the code is there.
                    .overlay(alignment: .trailing) {
                        if store.deviceUnlock == .starting {
                            Button("Cancel") { store.cancelDeviceUnlock() }
                                .keyboardShortcut(.cancelAction)
                        }
                    }
            }
        }
    }
}

/// The row of "The CLI is locked" for a person without the master password: the recovery code and "Unlock".
/// The field is empty from the press on, as in `UnlockControls`. When the code worked, the sheet for a new
/// master password opens over the lists.
struct RecoveryUnlockControls: View {
    let environment: AppEnvironment
    let failure: String?

    @State private var code = ""
    /// From the press until the CLI has refused, or until the lists of an unlocked CLI show.
    @State private var isRunning = false
    @FocusState private var isFocused: Bool

    private var store: VaultStore { environment.store }

    var body: some View {
        StackControls(line: failure.map(StackLine.failure), isRow: true) {
            HStack(spacing: 8) {
                SecureField("Recovery code", text: $code, prompt: Text("Recovery code"))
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
                .disabled(code.isEmpty && !isRunning)
            }
        }
        .onAppear { isFocused = true }
        .onChange(of: code) { _, typed in
            if !typed.isEmpty { environment.closeUnlockFailure() }
        }
        .onChange(of: store.lockCount) {
            code = ""
            isRunning = false
            isFocused = true
        }
    }

    /// Return in the field and the default button can both get here for one key press.
    private func unlock() {
        guard !code.isEmpty, !isRunning else { return }
        let typed = SecretValue(code)
        code = ""
        isRunning = true
        environment.closeUnlockFailure()
        Task {
            do {
                try await store.unlockCLI(withRecoveryCode: typed)
                // The dots stay until the lists are there.
                await environment.offerNewPassword()
            } catch {
                isRunning = false
                let error = error as? VaultError ?? .outcomeUnknown
                // As in `UnlockControls`: a lock and an error about the session speak for themselves.
                guard error != .locked, !error.isAboutSession else { return }
                environment.feedback.showStackFailure(ErrorText.repeatable(error))
                isFocused = true
            }
        }
    }
}
