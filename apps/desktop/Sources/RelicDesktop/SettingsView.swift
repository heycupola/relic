import AppKit
import RelicDesktopCore
import SwiftUI

/// The Settings window. Every message here takes the place of something of its own size or
/// appears under everything, so no row moves when one shows.
struct SettingsView: View {
    /// What the second line of the telemetry row says in the place of its own sentence.
    private enum TelemetryNote {
        /// The trusted CLI has no command for the setting. Nothing went wrong.
        case unsupported
        case failure(String)
    }

    let environment: AppEnvironment

    @State private var pathDraft: String
    @State private var trustError: String?
    @State private var isValidating = false
    @State private var authAvailable: Bool
    @State private var hotKeyFailed: Bool
    @State private var authChangeError: String?
    @State private var sendsTelemetry = false
    /// False until the trusted CLI has said what it has saved.
    @State private var telemetryIsKnown = false
    @State private var isSettingTelemetry = false
    @State private var telemetryNote: TelemetryNote?
    @Environment(\.colorScheme) private var colorScheme

    private var settings: AppSettings { environment.settings }

    init(environment: AppEnvironment) {
        self.environment = environment
        // Set here and not when the view appears, where the new path would clear the error.
        _pathDraft = State(initialValue: environment.settings.trustedExecutable?.configuredPath ?? "")
        var setupError: String?
        if case .needsSetup(let error?) = environment.store.phase { setupError = error.message }
        _trustError = State(initialValue: setupError)
        _authAvailable = State(initialValue: LocalAuthenticator.isAvailable)
        _hotKeyFailed = State(initialValue: !environment.hotKeyRegistered)
    }

    var body: some View {
        Form {
            executableSection
            securitySection
            recoverySection
            approvalsSection
            updatesSection
            keyboardSection
        }
        .formStyle(.grouped)
        // Again for every file that is trusted, and not at all while none is.
        .task(id: settings.trustedExecutable?.sha256) { await readTelemetry() }
        // Once the lists have answered, and again after every unlock.
        .task(id: canAskForRecovery) {
            if canAskForRecovery { await environment.recovery.load() }
        }
        .onChange(of: pathDraft) { trustError = nil }
        .onChange(of: settings.requireAuthentication) { environment.store.configurationDidChange() }
        .onChange(of: settings.hotKey) {
            environment.applyHotKey()
            hotKeyFailed = !environment.hotKeyRegistered
        }
    }

    // MARK: Relic CLI

    private var executableSection: some View {
        Section {
            HStack {
                TextField("Executable", text: $pathDraft, prompt: Text(verbatim: "/opt/homebrew/bin/relic"))
                    .font(RelicTheme.monoDataFont)
                    .autocorrectionDisabled()
                    .onSubmit(trustDraft)
                    .disabled(isValidating)
                    .accessibilityLabel("Absolute path to the relic executable")
                Button("Choose…") {
                    if let path = environment.chooseExecutable() { pathDraft = path }
                }
                .disabled(isValidating)
                // Not disabled while it checks: the dots are white, for the violet button.
                Button(action: trustDraft) {
                    BusyLabel(title: "Trust", isBusy: isValidating, shape: .bits, busyLabel: "Checking")
                }
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
                .disabled(!canTrust && !isValidating)
            }
            trustedRow
            telemetryRow
        } header: {
            Text("Relic CLI")
        } footer: {
            executableFooter
        }
    }

    /// As high with nothing trusted as with a path and its fingerprint.
    private var trustedRow: some View {
        HStack {
            if let trusted = settings.trustedExecutable {
                VStack(alignment: .leading, spacing: 2) {
                    Text(trusted.resolvedPath)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                    Text(verbatim: "SHA-256 \(trusted.shortFingerprint)…")
                        .foregroundStyle(.secondary)
                }
                .font(RelicTheme.monoDataFont)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                Button("Forget", role: .destructive) {
                    environment.trust(nil)
                    trustError = nil
                }
            } else {
                Text("Not configured")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(minHeight: 36)
    }

    /// Two lines, whichever it holds.
    @ViewBuilder
    private var executableFooter: some View {
        if let trustError {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "exclamationmark.circle.fill")
                    .accessibilityHidden(true)
                Text(trustError)
                    .lineLimit(2, reservesSpace: true)
            }
            .font(RelicTheme.metaFont)
            .foregroundStyle(RelicTheme.error(for: colorScheme))
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(trustError)
            .accessibilityElement(children: .combine)
        } else {
            Text("Relic Desktop runs only this file, with no shell.\nAfter a CLI update you’ll be asked to trust it again.")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(2, reservesSpace: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Not lit for the file that is trusted already, unless it has to be trusted again.
    private var canTrust: Bool {
        let path = pathDraft.trimmingCharacters(in: .whitespaces)
        guard !path.isEmpty, !isValidating else { return false }
        if case .needsSetup = environment.store.phase { return true }
        return path != settings.trustedExecutable?.configuredPath
    }

    private func trustDraft() {
        guard canTrust else { return }
        let path = pathDraft
        isValidating = true
        trustError = nil
        Task {
            let result = await environment.trustExecutable(at: path)
            isValidating = false
            if case .failure(let error) = result { trustError = error.message }
        }
    }

    // MARK: The CLI's telemetry

    /// The CLI's own setting, for what the person runs in a terminal. It is a file of the CLI's
    /// on this Mac: reading and changing it sends no request and reads nothing of the account,
    /// so the row works while the app is locked.
    private var telemetryRow: some View {
        Toggle(isOn: telemetryBinding) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Share anonymous usage data from the Relic CLI")
                telemetryLine
            }
        }
        .disabled(!telemetryIsKnown || isSettingTelemetry)
    }

    /// One line, whichever it holds.
    private var telemetryLine: some View {
        let sentence: String
        var color = Color.secondary
        switch telemetryNote {
        case .failure(let reason):
            sentence = reason
            color = RelicTheme.error(for: colorScheme)
        case .unsupported:
            sentence = VaultError.unsupportedCLI.brief
        case nil:
            sentence = "For what you run in Terminal. Relic Desktop’s own commands are never counted."
        }
        return Text(sentence)
            .font(RelicTheme.metaFont)
            .foregroundStyle(color)
            .lineLimit(1, reservesSpace: true)
            .help(sentence)
    }

    private var telemetryBinding: Binding<Bool> {
        Binding(
            get: { sendsTelemetry },
            set: { isOn in setTelemetry(isOn) }
        )
    }

    /// Until the CLI has answered, and without a trusted file, the switch is off and can't be used.
    private func readTelemetry() async {
        sendsTelemetry = false
        telemetryIsKnown = false
        telemetryNote = nil
        guard let client = environment.telemetry else { return }
        do {
            let isOn = try await client.sendsTelemetry()
            // Another file is trusted by now, and its own answer is on its way.
            guard !Task.isCancelled else { return }
            sendsTelemetry = isOn
            telemetryIsKnown = true
        } catch {
            guard !Task.isCancelled else { return }
            let error = error as? VaultError ?? .invalidOutput
            telemetryNote = error == .unsupportedCLI ? .unsupported : .failure(error.brief)
        }
    }

    private func setTelemetry(_ isOn: Bool) {
        guard telemetryIsKnown, !isSettingTelemetry, isOn != sendsTelemetry,
              let client = environment.telemetry, let executable = settings.trustedExecutable?.sha256 else { return }
        sendsTelemetry = isOn
        isSettingTelemetry = true
        telemetryNote = nil
        Task {
            do {
                try await client.setTelemetry(isOn)
            } catch {
                let error = error as? VaultError ?? .outcomeUnknown
                // After an answer that never came, the CLI's file says which it is.
                var saved: Bool?
                if error == .outcomeUnknown { saved = try? await client.sendsTelemetry() }
                // What another file answered is not about the one that is trusted now.
                if settings.trustedExecutable?.sha256 == executable, saved != isOn {
                    let reason = ErrorText.repeatable(error)
                    sendsTelemetry = !isOn
                    telemetryNote = .failure(reason)
                    Announcer.announce(reason)
                }
            }
            isSettingTelemetry = false
        }
    }

    // MARK: Security

    private var securitySection: some View {
        @Bindable var settings = environment.settings
        return Section {
            Toggle(isOn: requireAuthenticationBinding) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Require Touch ID or login password to unlock")
                    if !authAvailable {
                        Text("Device authentication isn’t available on this Mac.")
                            .font(RelicTheme.metaFont)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .disabled(!authAvailable && !settings.requireAuthentication)
            Picker("Auto-lock after inactivity", selection: $settings.autoLockMinutes) {
                ForEach(AppSettings.autoLockChoices, id: \.self) { minutes in
                    Text(minutes == 1 ? "1 minute" : "\(minutes) minutes").tag(minutes)
                }
            }
            Toggle("Clear the clipboard after saving a pasted value", isOn: $settings.clearClipboardAfterSave)
        } header: {
            Text("Security")
        } footer: {
            securityFooter
        }
    }

    /// Three lines, whichever it holds. The last sentence is there because the first switch
    /// could be read as turning every prompt off.
    @ViewBuilder
    private var securityFooter: some View {
        if let authChangeError {
            Text(authChangeError)
                .font(RelicTheme.metaFont)
                .foregroundStyle(RelicTheme.warning(for: colorScheme))
                .lineLimit(3, reservesSpace: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text("Relic Desktop also locks when your Mac sleeps, the screen locks or the screen saver starts. Locking clears names, drafts and shown values from memory.\nShowing or copying a stored value asks every time, whatever the first setting says.")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(3, reservesSpace: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Turning the requirement off needs the same proof as unlocking, since Settings is reachable while locked.
    private var requireAuthenticationBinding: Binding<Bool> {
        Binding(
            get: { settings.requireAuthentication },
            set: { newValue in
                authChangeError = nil
                guard !newValue, authAvailable else {
                    settings.requireAuthentication = newValue
                    return
                }
                Task {
                    do {
                        try await LocalAuthenticator().authenticate(reason: "turn off authentication for Relic Desktop")
                        settings.requireAuthentication = false
                    } catch {
                        let failure = error as? VaultError
                        // After a cancelled prompt the switch is still on, and that says enough.
                        if failure != VaultError.authenticationCancelled {
                            authChangeError = failure?.message ?? "Authentication failed."
                        }
                    }
                }
            }
        )
    }

    // MARK: Recovery

    /// The status is about the account, so it is there only while the lists are.
    private var canAskForRecovery: Bool {
        environment.showsLists && environment.store.phase != .loading
    }

    /// Every button opens something in the main window, which has the sheets and the alerts.
    private var recoverySection: some View {
        let recovery = environment.recovery
        let hasCode = recovery.status?.codeCreatedAt != nil
        let isFree = canAskForRecovery && environment.isSessionFree
        // Not for a CLI without these commands: its sentence says to update it.
        let canRetry = if case .failed(let error) = recovery.state { error != .unsupportedCLI } else { false }
        let codeTitle = canRetry ? "Try Again" : hasCode ? "Replace…" : "Create…"
        return Section {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Recovery code")
                    recoveryLine
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                Button("Remove…", role: .destructive) {
                    environment.showMainWindow()
                    environment.actions.askToRemoveRecoveryCode()
                }
                .disabled(!hasCode || !isFree)
                Button("Check…") { environment.present(.checkRecoveryCode) }
                    .disabled(!hasCode || !isFree)
                Button {
                    if canRetry {
                        Task { await recovery.reload() }
                    } else {
                        environment.present(.recoveryCode)
                    }
                } label: {
                    // As wide as its longest title, so that the other buttons don't move when the status arrives.
                    ZStack {
                        Text("Replace…").hidden()
                        Text("Try Again").hidden()
                        Text(verbatim: codeTitle)
                    }
                }
                .accessibilityLabel(Text(verbatim: codeTitle))
                .disabled(!isFree || (!canRetry && recovery.status?.hasKeys != true))
            }
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Another device")
                    Text("Unlock it with the code that it shows.")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                Button("Approve…") { environment.present(.approveDevice) }
                    .disabled(!isFree)
            }
        } header: {
            Text("Recovery")
        }
    }

    /// Two lines, whichever it holds. Only an account without a code that works gets a colour.
    private var recoveryLine: some View {
        let sentence: String
        var color = Color.secondary
        switch environment.recovery.state {
        case .idle, .loading:
            sentence = canAskForRecovery ? " " : "Unlock Relic Desktop to see it."
        case .failed(.unsupportedCLI):
            sentence = VaultError.unsupportedCLI.brief
        case .failed(let error):
            sentence = error.brief
            color = RelicTheme.error(for: colorScheme)
        case .ready(let status):
            if environment.recovery.hasUnsavedCode {
                sentence = "The last code wasn’t saved. Make another one."
                color = RelicTheme.warning(for: colorScheme)
            } else if let created = status.codeCreatedAt {
                sentence = "Created \(VaultFormat.day(created))"
            } else if !status.hasKeys {
                sentence = "Create your master password first."
            } else if status.passkeys > 0 {
                sentence = "None. Without your passkey, nobody can help if you forget the master password."
                color = RelicTheme.warning(for: colorScheme)
            } else {
                sentence = "None. If you forget your master password, your secrets are lost."
                color = RelicTheme.warning(for: colorScheme)
            }
        }
        return Text(verbatim: sentence)
            .font(RelicTheme.metaFont)
            .foregroundStyle(color)
            .lineLimit(2, reservesSpace: true)
            .help(sentence)
    }

    // MARK: Agent approvals, updates and keyboard

    private var approvalsSection: some View {
        Section {
            if environment.approvals.isRunning {
                Text("While Relic Desktop is running, `relic mcp` asks here before it runs a command that needs secrets. Each approval needs Touch ID or your login password.")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "exclamationmark.triangle")
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Agent approvals are unavailable")
                        if let startError = environment.approvals.startError {
                            Text(startError)
                                .font(RelicTheme.metaFont)
                        }
                    }
                }
                .foregroundStyle(RelicTheme.warning(for: colorScheme))
                .accessibilityElement(children: .combine)
            }
        } header: {
            Text("Agent approvals")
        }
    }

    private var updatesSection: some View {
        @Bindable var updates = environment.updates
        return Section {
            LabeledContent("Version", value: updates.versionText)
            if updates.isAvailable {
                Toggle("Check for updates automatically", isOn: $updates.automaticallyChecksForUpdates)
            } else {
                Text("Updates are available in the signed release build.")
                    .foregroundStyle(.secondary)
            }
        } header: {
            Text("Updates")
        }
    }

    /// The last section, so its message appears under everything.
    private var keyboardSection: some View {
        @Bindable var settings = environment.settings
        return Section {
            Picker("Open command palette", selection: $settings.hotKey) {
                ForEach(HotKeyPreset.allCases) { Text($0.title).tag($0) }
            }
        } header: {
            Text("Keyboard")
        } footer: {
            if hotKeyFailed {
                Text("That shortcut couldn’t be registered. Choose another.")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(RelicTheme.error(for: colorScheme))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}
