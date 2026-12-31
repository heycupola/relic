import RelicDesktopCore
import SwiftUI

/// What the window shows while there is no list: locked, waiting for Touch ID, not set up, or
/// without a session of the CLI. The mark, the title and the message are the same views in all
/// of them, and the controls and the line under them have one place and one size
/// (`StackControls`), so going from one to the next moves nothing.
struct FullWindowView: View {
    /// What the stack offers for a phase. A step of the CLI's session is offered only when the
    /// trusted CLI can do it for the app. Otherwise its own sentence says what to run in Terminal.
    private enum Offer {
        case setup(VaultError?)
        case unlock(VaultError?)
        case authentication
        case signIn(VaultError)
        case masterPassword(VaultError)
        case newMasterPassword
        case dashboard(VaultError)
        case reload(VaultError)
    }

    private static let lockedMessage = "Unlocking loads names, not values.\nA value is decrypted only when you ask for it."
    private static let setupMessage = "Relic Desktop runs only the file you trust here, with no shell.\nIn Terminal, `which relic` prints its path."
    private static let settingsHint = "Or turn off “Require Touch ID or login password to unlock” in Settings."
    private static let signInMessage = "The Relic CLI has no session on this Mac.\nSigning in opens withrelic.com in your browser."
    private static let codeMessage = "Check that your browser shows this code,\nthen approve the sign-in there."
    private static let approvedMessage = "The browser approved the sign-in."
    private static let masterPasswordMessage = "Your master password decrypts your private key on this Mac.\nThe Relic CLI stores it. This app doesn’t."
    private static let storedPasswordMessage = "The master password was probably changed on another device.\nEnter the current one. The Relic CLI stores it, this app doesn’t."
    private static let askDeviceMessage = "If Relic is unlocked in your browser, approve this Mac there.\nIf not, run `relic device approve` on a device where it is."
    private static let deviceApprovedMessage = "The other device approved this Mac."
    private static let recoveryCodeMessage = "Afterwards you choose a new master password.\nIf you have lost every way in, nobody can recover your secrets."
    private static let newMasterPasswordMessage = "It encrypts your private key on this Mac.\nIt is never sent to Relic, so nobody there can reset it."
    private static let noKeysMessage = "This account has no master password yet.\nSet one in the dashboard or with `relic` in Terminal, then reload."

    let environment: AppEnvironment
    let phase: VaultStore.Phase

    /// True while the locked stack asks for the recovery code in the place of the master password.
    @State private var usesRecoveryCode = false

    private var store: VaultStore { environment.store }

    var body: some View {
        let offer = offer
        GeometryReader { proxy in
            VStack(spacing: 0) {
                RelicMark(size: 52)
                Text(title(of: offer))
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                    .lineLimit(1)
                    .padding(.top, 18)
                    .accessibilityAddTraits(.isHeader)
                // Two lines are always there, so a short message leaves the controls where they are.
                Text(InlineCode.attributed(message(of: offer)))
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2...4)
                    .frame(maxWidth: 440)
                    .padding(.top, 5)
                controls(of: offer)
                    .padding(.top, 14)
                    .disabled(waitsForAnotherChange)
                if case .masterPassword = offer, !asksDevice {
                    otherWays
                        .padding(.top, 6)
                        .disabled(waitsForAnotherChange || store.isUnlockingCLI)
                }
            }
            .padding(.horizontal, 24)
            // A little above the middle at every window size.
            .padding(.top, max(0, proxy.size.height * 0.44 - 86))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        // The height above is the whole window's, with its title bar.
        .ignoresSafeArea()
        // An empty toolbar keeps the title bar as tall as it is over the list, so the window's
        // buttons don't jump when the vault unlocks.
        .toolbar {
            ToolbarItem {
                Spacer()
            }
        }
        .onChange(of: store.signIn) { _, signIn in
            announce(signIn, code: "Sign-in code", waitingFor: "approval in the browser")
        }
        .onChange(of: store.deviceUnlock) { _, unlock in
            announce(unlock, code: "Code for the other device", waitingFor: "approval there")
        }
        .onChange(of: store.lockCount) { usesRecoveryCode = false }
    }

    private var offer: Offer {
        switch phase {
        case .needsSetup(let error):
            return .setup(error)
        case .authenticating:
            return .authentication
        case .failed(let error):
            switch error {
            case .signedOut where store.canOffer(.signIn): return .signIn(error)
            case .cliLocked where store.canOffer(.unlock): return .masterPassword(error)
            case .passwordIncorrect where store.canOffer(.unlock): return .masterPassword(error)
            case .noKeys: return store.canOffer(.createPassword) ? .newMasterPassword : .dashboard(error)
            default: return .reload(error)
            }
        case .locked(let error?) where error != .authenticationCancelled:
            return .unlock(error)
        // After a cancelled prompt the plain locked screen is enough.
        case .locked, .loading, .ready:
            return .unlock(nil)
        }
    }

    private func title(of offer: Offer) -> String {
        switch offer {
        case .setup(let error): error?.title ?? "Connect the Relic CLI"
        case .unlock(let error): error?.title ?? "Locked"
        case .authentication: "Locked"
        case .newMasterPassword: "Create your master password"
        // The list is asked behind the stack, and "Signed out" is no longer true.
        case .signIn where store.signIn == .finishing: "Signed in"
        case .masterPassword where store.deviceUnlock == .finishing: "Unlocked"
        case .masterPassword where asksDevice: "Use another device or browser"
        case .masterPassword where usesRecoveryCode: "Use your recovery code"
        case .masterPassword(.passwordIncorrect), .reload(.passwordIncorrect): "Stored password doesn’t work"
        case .signIn(let error), .masterPassword(let error), .dashboard(let error), .reload(let error): error.title
        }
    }

    private func message(of offer: Offer) -> String {
        switch offer {
        case .setup:
            return Self.setupMessage
        case .unlock(.authenticationUnavailable?):
            // The setting can help here and nowhere else, so the sentence is the lock screen's own.
            return VaultError.authenticationUnavailable.message + "\n" + Self.settingsHint
        case .unlock(let error):
            return error?.message ?? Self.lockedMessage
        case .authentication:
            return Self.lockedMessage
        case .signIn:
            switch store.signIn {
            case .waiting: return Self.codeMessage
            case .finishing: return Self.approvedMessage
            case .idle, .starting, .failed: return Self.signInMessage
            }
        case .masterPassword where store.deviceUnlock == .finishing:
            return Self.deviceApprovedMessage
        case .masterPassword where asksDevice:
            return Self.askDeviceMessage
        case .masterPassword where usesRecoveryCode:
            return Self.recoveryCodeMessage
        case .masterPassword(.passwordIncorrect):
            return Self.storedPasswordMessage
        case .masterPassword:
            return Self.masterPasswordMessage
        case .newMasterPassword:
            return Self.newMasterPasswordMessage
        case .dashboard:
            return Self.noKeysMessage
        case .reload(let error):
            // The app's own note is under the button. It doesn't say where to type the password.
            return error.unlockNote == nil ? error.message : VaultError.cliLocked(detail: nil).message
        }
    }

    @ViewBuilder
    private func controls(of offer: Offer) -> some View {
        switch offer {
        case .setup(let error):
            SetupControls(environment: environment, error: error)
        case .unlock:
            StackControls(line: nil) {
                StackButton(title: "Unlock") { environment.unlock() }
            }
        case .authentication:
            StackControls(line: nil) {
                DotSpinner(shape: .atom, size: 30, label: "Waiting for authentication")
                    .foregroundStyle(.secondary)
            }
        case .signIn:
            SignInControls(environment: environment, failure: failure)
        case .masterPassword where asksDevice:
            DeviceUnlockControls(environment: environment)
        case .masterPassword where usesRecoveryCode:
            RecoveryUnlockControls(environment: environment, failure: failure)
        case .masterPassword(let error):
            UnlockControls(environment: environment, note: error.unlockNote, failure: failure)
        case .newMasterPassword:
            CreatePasswordControls(environment: environment, failure: failure)
        case .dashboard:
            StackControls(line: failure.map(StackLine.failure)) {
                HStack(spacing: 8) {
                    Button("Open Dashboard") { environment.openDashboard() }
                    StackButton(title: "Reload") { environment.reload() }
                }
            }
        case .reload(let error):
            StackControls(line: failure.map(StackLine.failure) ?? error.unlockNote.map(StackLine.note)) {
                StackButton(title: "Reload") { environment.reload() }
            }
        }
    }

    /// The ways in without the master password. Under everything else, so nothing moves when a CLI without
    /// them takes the row away. A CLI that refused one says in the line above that it needs an update.
    private var otherWays: some View {
        HStack(spacing: 16) {
            if store.canOffer(.unlockWithDevice) {
                Button("Use Another Device or Browser") {
                    environment.closeUnlockFailure()
                    store.startDeviceUnlock()
                }
            }
            if usesRecoveryCode {
                Button("Use the Master Password") {
                    environment.closeUnlockFailure()
                    usesRecoveryCode = false
                }
            } else if store.canOffer(.unlockWithRecoveryCode) {
                Button("Use a Recovery Code") {
                    environment.closeUnlockFailure()
                    usesRecoveryCode = true
                }
            }
        }
        .buttonStyle(.link)
        .font(RelicTheme.metaFont)
    }

    /// Whether another device or the browser is asked for the key now.
    private var asksDevice: Bool {
        switch store.deviceUnlock {
        case .starting, .waiting, .finishing: true
        case .idle, .failed: false
        }
    }

    /// "Sign Out…" is in the menus while a state without a session is in front, and a change
    /// that was sent before the session ended can still run. Neither has dots here, so the
    /// controls wait until it has answered.
    private var waitsForAnotherChange: Bool {
        if case .failed = phase { store.isSigningOut || store.isSaving } else { false }
    }

    /// Why the last step that was tried from here failed. A sign-in keeps its own failure in the
    /// store, also after the CLI refused it and "Sign In" gave its place to "Reload".
    private var failure: String? {
        if let said = environment.feedback.stackFailure { return said }
        if case .failed(let error) = store.signIn { return error.brief }
        if case .failed(let error) = store.deviceUnlock { return error.brief }
        return nil
    }

    /// The other failures of the stack are announced by `WindowFeedback` when they are set.
    private func announce(_ state: VaultStore.SignInState, code label: String, waitingFor answer: String) {
        switch state {
        case .waiting(let code):
            Announcer.announce("\(label) \(SignInControls.spelled(code.userCode)). Waiting for \(answer).")
        case .failed(let error):
            Announcer.announce(error.brief)
        case .idle, .starting, .finishing:
            break
        }
    }
}
