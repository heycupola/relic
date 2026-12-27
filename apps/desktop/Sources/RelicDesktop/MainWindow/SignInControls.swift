import AppKit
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

    @Environment(\.colorScheme) private var colorScheme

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
                    well(code)
                    // The store opened the page once, when the code arrived.
                    Button("Open Browser") { store.openPage(code.page) }
                    Button("Cancel") { store.cancelSignIn() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
    }

    /// The code in a box of the path field's shape. It can be selected, and nothing can be typed.
    private func well(_ code: SignInCode) -> some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        return HStack(spacing: 8) {
            Text(verbatim: code.userCode)
                .font(.system(size: 15, weight: .semibold, design: .monospaced))
                .tracking(1)
                .lineLimit(1)
                .textSelection(.enabled)
            Spacer(minLength: 0)
            DotSpinner(shape: .atom, size: 14, label: "Waiting for approval in the browser")
                .foregroundStyle(.secondary)
        }
        .padding(.leading, 10)
        .padding(.trailing, 9)
        .frame(height: 28)
        .background(colorScheme == .dark ? Color.white.opacity(0.08) : Color(nsColor: .textBackgroundColor))
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Sign-in code")
        .accessibilityValue(Text(verbatim: Self.spelled(code.userCode)))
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
