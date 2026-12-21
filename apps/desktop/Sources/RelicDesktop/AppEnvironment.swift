import AppKit
import RelicDesktopCore

@MainActor
final class AppEnvironment {
    let settings: AppSettings
    let store: VaultStore
    let approvals = ApprovalController()
    let updates: UpdateController
    let validator = ExecutableValidator()
    private(set) var hotKeyRegistered = true

    private let hotKeys = HotKeyManager()
    private lazy var palette = PaletteController(environment: self)
    private var workspaceObservers: [NSObjectProtocol] = []
    private var distributedObservers: [NSObjectProtocol] = []
    private var idleTimer: Timer?

    init() {
        let settings = AppSettings()
        let validator = ExecutableValidator()
        let runner = ProcessCommandRunner()
        self.settings = settings
        self.updates = UpdateController()
        self.store = VaultStore(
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
    }

    func start() {
        NSApp.setActivationPolicy(.accessory)
        updates.start()
        hotKeys.onPress = { [weak self] in self?.palette.toggle() }
        applyHotKey()
        installLockTriggers()
        approvals.start()
        idleTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.lockIfIdle() }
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

    func closePalette() {
        palette.hide()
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
