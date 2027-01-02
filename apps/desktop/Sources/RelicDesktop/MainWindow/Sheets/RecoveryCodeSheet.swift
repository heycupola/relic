import RelicDesktopCore
import SwiftUI

/// Creates the recovery code or replaces it, then shows it once, in the same sheet at the same size. As with a
/// service account's token, the code is a `SecretValue` in this view's state and nowhere else. Closing the
/// sheet drops it, and so does a lock.
struct RecoveryCodeSheet: View {
    static let size = CGSize(width: 480, height: 320)

    /// For an answer that never came. The code was in that answer.
    private static let unconfirmed = Notice(
        title: "Create your recovery code again",
        message: "The Relic CLI didn’t confirm the new code, and it was never shown. The one you had may not work any more."
    )

    let environment: AppEnvironment

    @State private var failure: VaultError?
    @State private var note: String?
    @State private var isRunning = false
    /// Set once the code exists. From then on the sheet shows it and nothing else.
    @State private var code: SecretValue?

    private var recovery: RecoveryStore { environment.recovery }

    var body: some View {
        // One container for both faces, as in `NewServiceAccountSheet`.
        ZStack {
            if let code {
                NewRecoveryCode(environment: environment, code: code)
            } else {
                form
            }
        }
        .task { await recovery.load() }
        // The code leaves memory with the sheet, and with the session.
        .onDisappear { code = nil }
        .onChange(of: environment.store.lockCount) { code = nil }
    }

    // MARK: The form

    private var form: some View {
        let dots = GuardedDots(recovery.guarded, command: .lock, label: "Creating")
        let status = recovery.status
        return SheetScaffold(
            title: SheetTitle.plain("Recovery Code"),
            slot: slot,
            leading: tryAgain,
            action: SheetAction(
                title: status?.codeCreatedAt == nil ? "Create" : "Replace",
                isEnabled: status?.hasKeys == true && environment.isSessionFree,
                isBusy: isRunning,
                busyShape: dots.shape,
                busyLabel: dots.label,
                perform: create
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            if let status {
                LabeledContent("Current code") {
                    Text(verbatim: status.codeCreatedAt.map { "Created \(VaultFormat.day($0))" } ?? "None")
                }
                .frame(minHeight: 34)
                LabeledContent("Passkeys") {
                    Text(verbatim: status.passkeys == 0 ? "None" : status.passkeys.formatted())
                }
                .frame(minHeight: 34)
            } else {
                SkeletonRow(upper: 132, lower: 176, label: loadFailure == nil ? "Loading the recovery code" : nil)
                SkeletonRow(upper: 104, lower: 152)
            }
        }
        // The answer of "Create" holds the code. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
    }

    private var loadFailure: VaultError? {
        if case .failed(let error) = recovery.state { error } else { nil }
    }

    private var slot: SheetSlot? {
        if let failure { return .error(failure.brief) }
        if let loadFailure { return .error(loadFailure.brief) }
        guard let status = recovery.status else { return nil }
        if let note { return .warning(note) }
        if recovery.hasUnsavedCode {
            return .warning("You made a code and didn’t save it. An older one no longer works. Create another and save it.")
        }
        if status.codeCreatedAt != nil {
            return .warning("The current code stops working as soon as the new one is created. The new one is shown once.")
        }
        return .note("The code opens your secrets and sets a new master password when you forget the old one. It is shown once. If you lose every way in, nobody can recover your secrets.")
    }

    /// Not for a CLI without these commands: its sentence says to update it.
    private var tryAgain: SheetAction? {
        guard let loadFailure, loadFailure != .unsupportedCLI else { return nil }
        let recovery = recovery
        return SheetAction(title: "Try Again") {
            Task { await recovery.reload() }
        }
    }

    /// The store asks for Touch ID or the login password, for the code that is on screen here.
    private func create() {
        guard recovery.status?.hasKeys == true, !isRunning, environment.isSessionFree else { return }
        let recovery = recovery
        isRunning = true
        failure = nil
        note = nil
        Task {
            let result = await environment.actions.submit(ifUnknown: Self.unconfirmed) {
                try await recovery.createCode()
            }
            isRunning = false
            switch result {
            case .done(let new):
                code = new
            case .failed(.authenticationCancelled), .dropped:
                // The person knows what they did, or the sheet is closed.
                break
            case .failed(.reviewChanged):
                note = "Your recovery code changed elsewhere. Look at it again."
            case .failed(let error):
                failure = error
            }
        }
    }
}

/// The second face: the new code, large enough to write down. It isn't hidden first, because this is the only
/// time it can be read. "Done" waits until the person says that they have it, and no key closes the sheet.
private struct NewRecoveryCode: View {
    let environment: AppEnvironment
    let code: SecretValue

    /// What the slot says after a button: where the code is now.
    @State private var result: SheetSlot?
    @State private var isSaved = false

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Your New Recovery Code"),
            slot: result ?? .note("Keep it where only you can get it, such as a password manager or on paper. It can’t be shown again."),
            action: SheetAction(title: "Done", isEnabled: isSaved, perform: done),
            isRunning: false,
            hasCancel: false,
            onCancel: {}
        ) {
            codeRow
            HStack(spacing: 6) {
                Button("Copy", action: copy)
                    .accessibilityLabel("Copy Recovery Code")
                Button("Save…", action: save)
                    .accessibilityLabel("Save Recovery Code")
                Button("Print…") { environment.actions.printRecoveryCode(code) }
                    .accessibilityLabel("Print Recovery Code")
            }
            .frame(maxWidth: .infinity)
            Toggle("I saved this code", isOn: $isSaved)
        }
        .interactiveDismissDisabled()
        .onAppear { Announcer.announce("Recovery code created. It is shown once.") }
    }

    /// Two lines of four groups. It can't be selected: a copy of the system's would stay on the clipboard.
    private var codeRow: some View {
        let groups = code.reveal().split(separator: "-").map(String.init)
        let half = groups.count / 2
        let lines = [groups[..<half], groups[half...]].map { $0.joined(separator: "-") }
        return VStack(spacing: 4) {
            ForEach(lines.indices, id: \.self) { index in
                Text(verbatim: lines[index])
            }
        }
        .font(.system(size: 17, weight: .semibold, design: .monospaced))
        .tracking(1)
        .textSelection(.disabled)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Recovery code")
        .accessibilityValue(Text(verbatim: SignInControls.spelled(code.reveal())))
    }

    /// Marked on the clipboard as a secret's value is: for this Mac only, and cleared after 30 seconds and by
    /// a lock.
    private func copy() {
        environment.projects.copyToken(code)
        result = .note("Copied. The clipboard is cleared in 30 seconds, so paste it now.")
    }

    private func save() {
        environment.actions.saveRecoveryCode(code) { saved in
            switch saved {
            case .success(let name):
                result = .note("Saved as “\(name)”. Whoever can read this file can open your account.")
            case .failure(let error):
                result = .error(error.brief)
            }
        }
    }

    private func done() {
        guard isSaved else { return }
        environment.recovery.codeWasSaved()
        environment.router.closeSheet()
    }
}
