import AppKit
import RelicDesktopCore
import SwiftUI

/// The Settings window. Every message here takes the place of something of its own size or
/// appears under everything, so no row moves when one shows.
struct SettingsView: View {
    let environment: AppEnvironment

    @State private var pathDraft: String
    @State private var trustError: String?
    @State private var isValidating = false
    @State private var authAvailable: Bool
    @State private var hotKeyFailed: Bool
    @State private var authChangeError: String?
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
            approvalsSection
            updatesSection
            keyboardSection
        }
        .formStyle(.grouped)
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
