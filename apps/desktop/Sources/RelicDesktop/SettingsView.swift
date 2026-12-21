import AppKit
import RelicDesktopCore
import SwiftUI

struct SettingsView: View {
    let environment: AppEnvironment
    let onDone: () -> Void

    @State private var pathDraft = ""
    @State private var trustError: String?
    @State private var isValidating = false
    @State private var authAvailable = true
    @State private var hotKeyFailed = false
    @State private var authChangeError: String?
    @Environment(\.colorScheme) private var colorScheme

    private var settings: AppSettings { environment.settings }

    var body: some View {
        @Bindable var settings = settings
        @Bindable var updates = environment.updates
        VStack(spacing: 0) {
            HStack {
                Button(action: onDone) {
                    Label("Back", systemImage: "chevron.left")
                }
                .buttonStyle(.borderless)
                .accessibilityHint("Escape")
                Spacer()
                Text("Settings")
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                Spacer()
                Color.clear.frame(width: 50, height: 1)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            Divider()

            Form {
                Section {
                    HStack {
                        TextField("Executable", text: $pathDraft, prompt: Text("/opt/homebrew/bin/relic"))
                            .font(RelicTheme.monoDataFont)
                            .autocorrectionDisabled()
                            .onSubmit(trustDraft)
                            .accessibilityLabel("Absolute path to the relic executable")
                        Button("Choose…") {
                            if let path = environment.chooseExecutable() { pathDraft = path }
                        }
                    }
                    HStack {
                        if let trusted = settings.trustedExecutable {
                            VStack(alignment: .leading, spacing: 2) {
                                Label("Trusted", systemImage: "checkmark.seal.fill")
                                    .foregroundStyle(RelicTheme.success(for: colorScheme))
                                Text(trusted.resolvedPath).font(RelicTheme.monoDataFont).textSelection(.enabled)
                                Text("SHA-256 \(trusted.shortFingerprint)…").font(RelicTheme.monoDataFont).foregroundStyle(.secondary)
                            }
                            .accessibilityElement(children: .combine)
                        } else {
                            Label("Not configured", systemImage: "questionmark.circle").foregroundStyle(.secondary)
                        }
                        Spacer()
                        if isValidating { ProgressView().controlSize(.small) }
                        if settings.trustedExecutable != nil {
                            Button("Forget", role: .destructive) {
                                environment.trust(nil)
                                trustError = nil
                            }
                        }
                        Button("Trust", action: trustDraft)
                            .buttonStyle(.borderedProminent)
                            .tint(RelicTheme.electric)
                            .disabled(pathDraft.trimmingCharacters(in: .whitespaces).isEmpty || isValidating)
                    }
                    if let trustError {
                        StatusBanner(kind: .error, symbol: "exclamationmark.triangle.fill", message: trustError)
                    }
                } header: {
                    Text("Relic CLI")
                } footer: {
                    Text("Only this absolute path is run, directly with no shell, a minimal environment and time and output limits. It's pinned by content hash, so after an update you'll be asked to trust it again.")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                }

                Section {
                    Toggle("Require Touch ID or login password to unlock", isOn: requireAuthenticationBinding)
                        .disabled(!authAvailable && !settings.requireAuthentication)
                    if let authChangeError {
                        StatusBanner(kind: .warning, symbol: "exclamationmark.triangle.fill", message: authChangeError)
                    }
                    if !authAvailable {
                        StatusBanner(kind: .warning, symbol: "exclamationmark.triangle.fill", message: "Device authentication isn't available on this Mac.")
                    }
                    Picker("Auto-lock after inactivity", selection: $settings.autoLockMinutes) {
                        ForEach(AppSettings.autoLockChoices, id: \.self) { minutes in
                            Text(minutes == 1 ? "1 minute" : "\(minutes) minutes").tag(minutes)
                        }
                    }
                    Toggle("Clear the clipboard after saving a pasted value", isOn: $settings.clearClipboardAfterSave)
                } header: {
                    Text("Security")
                } footer: {
                    Text("Relic Desktop also locks when your Mac sleeps, the screen locks or the screen saver starts. Locking clears names and drafts from memory.")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                }

                Section {
                    Label(
                        environment.approvals.isRunning
                            ? "Approving agent requests is available"
                            : "Agent approvals are unavailable",
                        systemImage: environment.approvals.isRunning ? "checkmark.circle.fill" : "exclamationmark.triangle"
                    )
                    .foregroundStyle(
                        environment.approvals.isRunning
                            ? RelicTheme.success(for: colorScheme)
                            : RelicTheme.warning(for: colorScheme)
                    )
                    if let error = environment.approvals.startError {
                        StatusBanner(kind: .warning, symbol: "exclamationmark.triangle.fill", message: error)
                    }
                    Text("While Relic Desktop is running, `relic mcp` asks this app to approve commands that need secrets. Each approval needs Touch ID or your login password. If the app isn't running, the CLI falls back to its own dialog or terminal prompt.")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                } header: {
                    Text("Agent approvals")
                }

                Section {
                    Picker("Open command palette", selection: $settings.hotKey) {
                        ForEach(HotKeyPreset.allCases) { Text($0.title).tag($0) }
                    }
                    if hotKeyFailed {
                        StatusBanner(kind: .error, symbol: "exclamationmark.triangle.fill", message: "That shortcut couldn't be registered. Choose another.")
                    }
                } header: {
                    Text("Keyboard")
                }

                Section {
                    LabeledContent("Version", value: environment.updates.versionText)
                    if environment.updates.isAvailable {
                        Toggle("Check for updates automatically", isOn: $updates.automaticallyChecksForUpdates)
                        Button("Check for Updates…") { environment.updates.checkForUpdates() }
                            .disabled(!environment.updates.canCheckForUpdates)
                    } else {
                        Text("Updates are available in the signed release build.")
                            .foregroundStyle(.secondary)
                    }
                } header: {
                    Text("Updates")
                } footer: {
                    Text("Updates are downloaded from GitHub Releases and verified with Sparkle's signed feed and update signatures before installing.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section {
                    Button("Quit Relic Desktop") { NSApp.terminate(nil) }
                }
            }
            .formStyle(.grouped)
        }
        .onAppear {
            pathDraft = settings.trustedExecutable?.configuredPath ?? ""
            authAvailable = LocalAuthenticator.isAvailable
            hotKeyFailed = !environment.hotKeyRegistered
        }
        .onChange(of: settings.requireAuthentication) { environment.store.configurationDidChange() }
        .onChange(of: settings.hotKey) {
            environment.applyHotKey()
            hotKeyFailed = !environment.hotKeyRegistered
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
                        authChangeError = (error as? VaultError)?.message ?? "Authentication failed."
                    }
                }
            }
        )
    }

    private func trustDraft() {
        let path = pathDraft.trimmingCharacters(in: .whitespaces)
        guard !path.isEmpty, !isValidating else { return }
        let validator = environment.validator
        isValidating = true
        trustError = nil
        Task {
            let result = await Task.detached { () -> Result<ValidatedExecutable, ExecutableTrustError> in
                do throws(ExecutableTrustError) {
                    return .success(try validator.validate(path: path))
                } catch {
                    return .failure(error)
                }
            }.value
            isValidating = false
            switch result {
            case .success(let executable):
                environment.trust(executable)
                Announcer.announce("Trusted \(executable.resolvedPath)")
            case .failure(let error):
                trustError = error.message
                Announcer.announce("Not trusted. \(error.message)")
            }
        }
    }
}
