import AppKit
import Observation
import RelicDesktopCore

@MainActor
final class AppEnvironment {
    let settings: AppSettings
    let store: VaultStore
    let browser: VaultBrowserModel
    let approvals = ApprovalController()
    let updates: UpdateController
    let validator = ExecutableValidator()
    private(set) var hotKeyRegistered = true

    private let hotKeys = HotKeyManager()
    private lazy var palette = PaletteController(environment: self)
    private lazy var mainWindow = MainWindowController(environment: self)
    private lazy var settingsWindow = SettingsWindowController(environment: self)
    private var workspaceObservers: [NSObjectProtocol] = []
    private var distributedObservers: [NSObjectProtocol] = []
    private var idleTimer: Timer?

    init() {
        let settings = AppSettings()
        let validator = ExecutableValidator()
        let runner = ProcessCommandRunner()
        self.settings = settings
        self.updates = UpdateController()
        let store = VaultStore(
            makeClient: {
                settings.trustedExecutable.map { trusted in
                    RelicCLIClient(
                        trusted: trusted,
                        verify: { candidate throws(ExecutableTrustError) in try validator.verify(candidate) },
                        runner: runner
                    )
                }
            },
            authenticator: LocalAuthenticator(),
            requiresAuthentication: { settings.requireAuthentication }
        )
        self.store = store
        self.browser = VaultBrowserModel(settings: settings, store: store)
    }

    /// At login the app starts in the menu bar only. Any other launch opens the main window.
    func start(launchedAtLogin: Bool) {
        updates.start()
        hotKeys.onPress = { [weak self] in self?.palette.toggle() }
        applyHotKey()
        installLockTriggers()
        resetBrowserOnLock()
        approvals.start()
        idleTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.lockIfIdle() }
        }
        if launchedAtLogin {
            updateActivationPolicy()
        } else {
            showMainWindow()
        }
    }

    func stop() {
        approvals.stop()
        store.lock()
    }

    func applyHotKey() {
        hotKeyRegistered = hotKeys.register(settings.hotKey)
    }

    func trust(_ executable: ValidatedExecutable?) {
        settings.trustedExecutable = executable
        store.configurationDidChange()
    }

    /// Checks the file at a path and trusts it when it passes. Settings and the first-run screen
    /// both trust through here. Hashing the file can take a moment, so it runs off the main thread.
    func trustExecutable(at draft: String) async -> Result<ValidatedExecutable, ExecutableTrustError> {
        let path = draft.trimmingCharacters(in: .whitespaces)
        let validator = self.validator
        let result = await Task.detached { () -> Result<ValidatedExecutable, ExecutableTrustError> in
            do throws(ExecutableTrustError) {
                return .success(try validator.validate(path: path))
            } catch {
                return .failure(error)
            }
        }.value
        switch result {
        case .success(let executable):
            trust(executable)
            Announcer.announce("Trusted \(executable.resolvedPath)")
        case .failure(let error):
            Announcer.announce("Not trusted. \(error.message)")
        }
        return result
    }

    func closePalette() {
        palette.hide()
    }

    // MARK: Windows

    var isMainWindowOpen: Bool { mainWindow.isOpen }

    func showMainWindow() {
        mainWindow.show()
    }

    func showSettings() {
        settingsWindow.show()
    }

    /// The app has a Dock icon and menus only while one of its standard windows is open.
    func updateActivationPolicy() {
        let policy: NSApplication.ActivationPolicy = mainWindow.isOpen || settingsWindow.isOpen ? .regular : .accessory
        guard NSApp.activationPolicy() != policy else { return }
        NSApp.setActivationPolicy(policy)
    }

    /// Window controllers call this while a window closes. The policy waits until it is gone.
    func windowDidClose() {
        Task { @MainActor [weak self] in
            self?.updateActivationPolicy()
        }
    }

    // MARK: Actions shared by the menus and the main window

    func select(_ section: VaultSection) {
        showMainWindow()
        browser.section = section
    }

    /// Opens the new credential sheet, or starts unlocking when the vault is locked.
    func newCredential() {
        showMainWindow()
        guard store.isUnlocked else {
            unlock()
            return
        }
        guard store.phase == .ready else { return }
        browser.isAddingCredential = true
    }

    /// Reloads the list and the selected item's detail, or starts unlocking when locked.
    func reload() {
        guard store.isUnlocked else {
            unlock()
            return
        }
        store.noteActivity()
        Task {
            await store.reload()
            if let id = browser.selection { await store.loadDetail(for: id) }
        }
    }

    func unlock() {
        Task { await store.unlock() }
    }

    func lock() {
        store.lock()
    }

    func focusSearch() {
        showMainWindow()
        mainWindow.focusSearch()
    }

    func openHelp() {
        guard let url = URL(string: "https://docs.withrelic.com/guides/desktop-app") else { return }
        NSWorkspace.shared.open(url)
    }

    /// Runs an open panel above whichever surface asked for it.
    func chooseExecutable() -> String? {
        palette.withAutoHideSuspended {
            let panel = NSOpenPanel()
            panel.title = "Choose the relic executable"
            panel.prompt = "Choose"
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = false
            panel.resolvesAliases = false
            panel.showsHiddenFiles = true
            panel.treatsFilePackagesAsDirectories = true
            for candidate in ["/opt/homebrew/bin", "/usr/local/bin"] where FileManager.default.fileExists(atPath: candidate) {
                panel.directoryURL = URL(fileURLWithPath: candidate)
                break
            }
            NSApp.activate(ignoringOtherApps: true)
            return panel.runModal() == .OK ? panel.url?.path : nil
        }
    }

    private func lockIfIdle() {
        store.autoLockIfIdle(timeout: TimeInterval(settings.autoLockMinutes * 60))
    }

    /// Observation reports one change, before it happens, so this registers again after each lock.
    private func resetBrowserOnLock() {
        withObservationTracking {
            _ = store.lockCount
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                self?.browser.reset()
                self?.resetBrowserOnLock()
            }
        }
    }

    private func installLockTriggers() {
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification,
                     NSWorkspace.sessionDidResignActiveNotification] {
            workspaceObservers.append(workspace.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.store.lock() }
            })
        }
        let distributed = DistributedNotificationCenter.default()
        for name in ["com.apple.screenIsLocked", "com.apple.screensaver.didstart"] {
            distributedObservers.append(distributed.addObserver(forName: .init(name), object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.store.lock() }
            })
        }
    }
}
