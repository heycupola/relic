import RelicDesktopCore
import SwiftUI

/// The controls of "Signed out" when the trusted CLI can sign in: the button, the dots while the
/// CLI asks for a code, and the code beside two buttons while the browser has the page. The
/// device code and the session stay with the CLI. The app has the code that the person compares
/// and the page it opens, and it shows the address of that page nowhere.
struct SignInControls: View {
    let environment: AppEnvironment
    /// Why the last attempt ended, for the line under "Sign In".
    let failure: String?

    private var store: VaultStore { environment.store }

    var body: some View {
        switch store.signIn {
        case .idle, .failed:
            StackControls(line: failure.map(StackLine.failure)) {
                StackButton(title: "Sign In", action: signIn)
            }
        case .starting:
            StackControls(line: nil) {
                DotSpinner(shape: .bits, size: 30, label: "Starting sign-in")
                    .foregroundStyle(.secondary)
            }
        case .finishing:
            // The browser approved. The list says next whether the CLI has the master password.
            StackControls(line: nil) {
                DotSpinner(shape: .bits, size: 30, label: "Signing in")
                    .foregroundStyle(.secondary)
            }
        case .waiting(let code):
            StackControls(line: nil, isRow: true) {
                HStack(spacing: 8) {
                    CodeWell(
                        code: code.userCode, label: "Sign-in code",
                        waitingFor: "Waiting for approval in the browser"
                    )
                    // The store opened the page once, when the code arrived.
                    Button("Open Browser") { store.openPage(code.page) }
                    Button("Cancel") { store.cancelSignIn() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
    }

    private func signIn() {
        // What the line says is about the attempt before.
        environment.feedback.closeStackFailure()
        store.startSignIn()
    }

    /// The code letter by letter with a pause at the dash, as VoiceOver should say it:
    /// "W D J B, M J H T".
    static func spelled(_ code: String) -> String {
        code.split(separator: "-")
            .map { group in group.map { String($0) }.joined(separator: " ") }
            .joined(separator: ", ")
    }
}
