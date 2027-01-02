import RelicDesktopCore
import SwiftUI

/// Lets another device or a browser into the account. The person types the code that it shows. The CLI finds
/// the device whose key gives this code, the sheet says which one that is, and "Approve" asks for Touch ID or
/// the login password.
struct ApproveDeviceSheet: View {
    static let size = CGSize(width: 480, height: 280)

    let environment: AppEnvironment

    @State private var typed = ""
    /// The devices that wait. Nil until the CLI has said them.
    @State private var waiting: [WaitingDevice]?
    /// The device with the typed code. Set for the second step.
    @State private var approval: RecoveryStore.DeviceApproval?
    @State private var failure: VaultError?
    @State private var isChecking = false
    @State private var isApproving = false
    @State private var isDenying = false
    @FocusState private var isFocused: Bool

    private var recovery: RecoveryStore { environment.recovery }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Approve Another Device"),
            slot: slot,
            action: action,
            isRunning: isApproving,
            cancelTitle: approval == nil ? "Cancel" : "Back",
            onCancel: cancel
        ) {
            if let approval {
                reviewedRows(approval)
            } else {
                TextField(text: $typed, prompt: Text(verbatim: "XXXX-XXXX-XXXX")) {
                    // Only what the person types is in the monospaced font.
                    Text("Code").font(.body)
                }
                .font(RelicTheme.monoDataFont)
                .autocorrectionDisabled()
                .focused($isFocused)
                .disabled(isChecking)
                LabeledContent("Waiting now") {
                    HStack(spacing: 8) {
                        Text(verbatim: waitingText)
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .help(waitingText)
                            .frame(maxWidth: 200, alignment: .trailing)
                        denyMenu
                    }
                }
            }
        }
        // The answer of "Approve" is a device in the account. No key may close the sheet under it.
        .interactiveDismissDisabled(isApproving)
        .onAppear { isFocused = true }
        .task { await loadWaiting() }
        .onChange(of: typed) { _, typed in
            if !typed.isEmpty { failure = nil }
        }
    }

    // MARK: Rows

    /// Empty while it isn't known, at the height of a name.
    private var waitingText: String {
        guard let waiting else { return " " }
        return waiting.isEmpty ? "None" : waiting.map(\.name).joined(separator: ", ")
    }

    /// Takes its place from the start, so that the names don't move when they arrive.
    private var denyMenu: some View {
        Menu("Deny") {
            ForEach(waiting ?? []) { device in
                Button { deny(device) } label: { Text(verbatim: device.name) }
            }
        }
        .fixedSize()
        .disabled((waiting ?? []).isEmpty || isChecking || isDenying || !environment.isSessionFree)
    }

    /// Without a widest size the form puts a long value under its label, and the rows no longer fit.
    @ViewBuilder
    private func reviewedRows(_ approval: RecoveryStore.DeviceApproval) -> some View {
        LabeledContent("Device") {
            Text(verbatim: approval.name)
                .foregroundStyle(Color.primary)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(approval.name)
                .frame(maxWidth: 320, alignment: .trailing)
        }
        LabeledContent("Code") {
            Text(verbatim: approval.code)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .accessibilityLabel(Text(verbatim: SignInControls.spelled(approval.code)))
        }
        if let email = approval.email {
            LabeledContent("Account") {
                Text(verbatim: email)
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .help(email)
                    .frame(maxWidth: 320, alignment: .trailing)
            }
        }
    }

    // MARK: Slot and button

    private var slot: SheetSlot {
        if let failure { return .error(failure.brief) }
        if approval != nil {
            return .warning("Approve only a request that you started yourself. This device will be able to read all your secrets.")
        }
        return .note("Start the unlock on the other device or in the other browser, then type the code that it shows.")
    }

    private var action: SheetAction {
        if approval == nil {
            return SheetAction(
                title: "Continue", isEnabled: DeviceCode.normalized(typed) != nil && environment.isSessionFree,
                isBusy: isChecking, busyShape: .bits, busyLabel: "Looking for the device", perform: review
            )
        }
        let dots = GuardedDots(recovery.guarded, command: .lock, label: "Approving")
        return SheetAction(
            title: "Approve", isEnabled: environment.isSessionFree, isBusy: isApproving,
            busyShape: dots.shape, busyLabel: dots.label, perform: approve
        )
    }

    // MARK: Actions

    private func cancel() {
        guard approval != nil else {
            environment.router.closeSheet()
            return
        }
        backToCode(nil)
    }

    private func backToCode(_ error: VaultError?) {
        approval = nil
        failure = error
        isFocused = true
    }

    /// The names only help to notice that a request ran out. A failure is no reason to say anything, except
    /// for a CLI that has no such command.
    private func loadWaiting() async {
        let recovery = recovery
        let result = await environment.actions.look { try await recovery.waitingDevices() }
        switch result {
        case .success(let devices)?: waiting = devices
        case .failure(.unsupportedCLI)?: failure = .unsupportedCLI
        case .failure?, nil: break
        }
    }

    private func deny(_ device: WaitingDevice) {
        guard !isDenying, !isChecking, environment.isSessionFree else { return }
        let recovery = recovery
        isDenying = true
        failure = nil
        Task {
            let result = await environment.actions.look { try await recovery.deny(device) }
            isDenying = false
            guard environment.router.sheet == .approveDevice else { return }
            switch result {
            case .success?:
                environment.feedback.showToast("Denied \(device.name)")
            case .failure(let error)?:
                failure = error
            case nil:
                return
            }
            await loadWaiting()
        }
    }

    /// Changes nothing and asks nothing.
    private func review() {
        guard approval == nil, !isChecking, !isDenying, environment.isSessionFree,
              let code = DeviceCode.normalized(typed) else { return }
        let recovery = recovery
        isChecking = true
        failure = nil
        Task {
            let result = await environment.actions.look { try await recovery.reviewDevice(withCode: code) }
            isChecking = false
            // "Cancel" works while the CLI is asked. What comes back then is about a sheet that is gone.
            guard environment.router.sheet == .approveDevice else { return }
            switch result {
            case .success(let found)?:
                approval = found
            case .failure(let error)?:
                failure = error
                isFocused = true
                if error == .deviceCodeMismatch { await loadWaiting() }
            case nil:
                break
            }
        }
    }

    private func approve() {
        guard let approval, !isApproving, environment.isSessionFree else { return }
        let recovery = recovery
        isApproving = true
        failure = nil
        Task {
            let result = await environment.actions.submit { try await recovery.approve(approval) }
            switch result {
            case .done:
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast("Approved \(approval.name)")
            case .failed(.authenticationCancelled), .dropped:
                isApproving = false
            case .failed(let error):
                isApproving = false
                switch error {
                case .deviceRequestExpired, .deviceCodeMismatch, .reviewChanged, .notFound(.request, _):
                    // This request can't be approved any more. The next one has another code.
                    typed = ""
                    backToCode(error)
                default:
                    failure = error
                }
            }
        }
    }
}
