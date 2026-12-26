import RelicDesktopCore
import SwiftUI

/// The first-run row: the path of the relic executable and the button that trusts it. Nothing
/// looks for the file. The person types its path or chooses it.
struct SetupControls: View {
    let environment: AppEnvironment
    /// Why a file that was trusted can't be used any more. Nil on the first run.
    let error: VaultError?

    @State private var path: String
    @State private var failure: String?
    @State private var isChecking = false
    @FocusState private var pathFocused: Bool
    @Environment(\.colorScheme) private var colorScheme

    init(environment: AppEnvironment, error: VaultError?) {
        self.environment = environment
        self.error = error
        // Set here and not when the view appears, where the new path would clear the message.
        let trustedPath = environment.settings.trustedExecutable?.configuredPath ?? ""
        _path = State(initialValue: error == nil ? "" : trustedPath)
        _failure = State(initialValue: error?.message)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField("Executable", text: $path, prompt: Text(verbatim: "/opt/homebrew/bin/relic"))
                    .textFieldStyle(.roundedBorder)
                    .labelsHidden()
                    .font(RelicTheme.monoDataFont)
                    .autocorrectionDisabled()
                    .focused($pathFocused)
                    .onSubmit(trust)
                    .disabled(isChecking)
                    .accessibilityLabel("Absolute path to the relic executable")
                Button("Choose…", action: choose)
                    .disabled(isChecking)
                // Not disabled while it checks: the dots are white, for the violet button.
                Button(action: trust) {
                    BusyLabel(title: "Trust", isBusy: isChecking, shape: .bits, busyLabel: "Checking")
                        .frame(minWidth: RelicTheme.largeButtonLabelWidth(64))
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .keyboardShortcut(.defaultAction)
                .disabled(draft.isEmpty)
            }
            .controlSize(.large)
            // Two lines are always there, like the message above the row.
            Text(failure ?? " ")
                .font(RelicTheme.metaFont)
                .foregroundStyle(RelicTheme.error(for: colorScheme))
                .lineLimit(2, reservesSpace: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityHidden(failure == nil)
        }
        .frame(width: 440)
        .onAppear {
            if error == nil { pathFocused = true }
        }
        .onChange(of: path) { failure = nil }
        .onChange(of: error) { _, newError in failure = newError?.message }
    }

    private var draft: String {
        path.trimmingCharacters(in: .whitespaces)
    }

    private func choose() {
        if let chosen = environment.chooseExecutable() { path = chosen }
    }

    /// Return in the field and the default button can both get here for one key press.
    private func trust() {
        let candidate = draft
        guard !candidate.isEmpty, !isChecking else { return }
        isChecking = true
        failure = nil
        Task {
            let result = await environment.trustExecutable(at: candidate)
            isChecking = false
            switch result {
            case .success:
                // The person just said they want to connect. Touch ID comes next, not a second button.
                environment.unlock()
            case .failure(let trustError):
                failure = trustError.message
            }
        }
    }
}
