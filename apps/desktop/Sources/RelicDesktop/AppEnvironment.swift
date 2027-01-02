import AppKit
import Observation
import RelicDesktopCore

@MainActor
final class AppEnvironment {
    let settings: AppSettings
    /// The personal vault, and the lock that the projects follow.
    let store: VaultStore
    let projects: ProjectStore
    /// The account's recovery code, and the devices that ask this Mac for the key.
    let recovery: RecoveryStore
    let browser: VaultBrowserModel
    let navigation: NavigationModel
    let secrets: SecretsModel
    let router: WindowRouter
    let feedback: WindowFeedback
    let actions: ProjectActions
    let approvals: ApprovalController
    let updates: UpdateController
    let validator = ExecutableValidator()
    private(set) var hotKeyRegistered = true

    private let hotKeys = HotKeyManager()
    private lazy var palette = PaletteController(environment: self)
    private lazy var mainWindow = MainWindowController(environment: self)
    private lazy var settingsWindow = SettingsWindowController(environment: self)
    private var workspaceObservers: [NSObjectProtocol] = []
    private var distributedObservers: [NSObjectProtocol] = []
    private var activationObserver: NSObjectProtocol?
    /// When the requests and grants were last loaded again because the app came to the front.
    private var accessReloadedOnActivation: Date?
    private var idleTimer: Timer?
    /// The fingerprint of the executable that has answered the vault's list in this run of the app.
    private var answeringExecutable: String?
    /// Makes the one kind of client that runs the trusted file, for the stores and for Settings.
    private let makeClient: @MainActor () -> RelicCLIClient?

    init() {
        let settings = AppSettings()
        let validator = ExecutableValidator()
        let runner = ProcessCommandRunner()
        // The client makes the tickets and the approval socket answers from them.
        let tickets = ConsentTickets()
        self.settings = settings
        self.updates = UpdateController()
        self.approvals = ApprovalController(tickets: tickets)
        let makeClient: @MainActor () -> RelicCLIClient? = {
            settings.trustedExecutable.map { trusted in
                RelicCLIClient(
                    trusted: trusted,
                    verify: { candidate throws(ExecutableTrustError) in try validator.verify(candidate) },
                    runner: runner,
                    tickets: tickets
                )
            }
        }
        self.makeClient = makeClient
        let store = VaultStore(
            makeClient: { makeClient() },
            authenticator: LocalAuthenticator(),
            requiresAuthentication: { settings.requireAuthentication }
        )
        store.onLock { tickets.removeAll() }
        // The store opens the page of a sign-in or of a request to another device with this.
        store.openPage = { page in NSWorkspace.shared.open(page) }
        // A value asks every time it is shown or copied. Nothing here looks at the setting that
        // the unlock follows, and `LocalAuthenticator` makes a new context for every prompt.
        let projects = ProjectStore(
            vault: store,
            makeClient: { makeClient() },
            authenticator: LocalAuthenticator(),
            clipboard: SecretPasteboard()
        )
        let recovery = RecoveryStore(
            vault: store, makeClient: { makeClient() }, authenticator: LocalAuthenticator()
        )
        let router = WindowRouter()
        let feedback = WindowFeedback()
        // Inside the lock, and not a turn later with the rest of `clearSession`: a step can end the
        // session and fail in the same turn, and what the stack says about it then has to stay.
        store.onLock { feedback.closeStackFailure() }
        let browser = VaultBrowserModel(settings: settings, store: store, feedback: feedback)
        let navigation = NavigationModel(settings: settings, store: projects, browser: browser)
        let secrets = SecretsModel(settings: settings, store: projects)
        self.store = store
        self.projects = projects
        self.recovery = recovery
        self.browser = browser
        self.navigation = navigation
        self.secrets = secrets
        self.router = router
        self.feedback = feedback
        self.actions = ProjectActions(
            store: projects, vault: store, recovery: recovery, browser: browser, navigation: navigation, secrets: secrets,
            router: router, feedback: feedback
        )
        navigation.onPlaceChange = { [weak self] keepsQuery in self?.placeDidChange(keepsQuery: keepsQuery) }
        browser.onSelectionChange = { [projects] in projects.values.hide() }
        actions.undoManager = { [weak self] in self?.mainWindow.undoManager }
        actions.panels.window = { [weak self] in self?.mainWindow.sheetParent }
    }

    /// At login the app starts in the menu bar only. Any other launch opens the main window.
    func start(launchedAtLogin: Bool) {
        updates.start()
        hotKeys.onPress = { [weak self] in self?.palette.toggle() }
        applyHotKey()
        installLockTriggers()
        clearSessionOnLock()
        loadProjectsOnUnlock()
        followVaultList()
        followProjects()
        followUnfinishedChanges()
        followActivation()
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

    /// True while a command replaces a project's key: a collaborator is removed, or a key is
    /// rotated. That takes minutes, and the CLI finishes it without the app.
    var isReplacingKey: Bool {
        projects.removing != nil || projects.rotating != nil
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
        showUnfinishedChange()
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

    /// The selected secret of the list in front, when the search leaves it there.
    var selectedSecret: SecretContext? {
        guard case .secrets(let project, let environment, let folder) = navigation.front,
              let secret = secrets.selectedSecret(of: environment, folder: folder) else { return nil }
        return SecretContext(project: project, environment: environment, secret: secret)
    }

    /// What the toolbar's "+" and File > New create: a row of the list in front.
    var newItem: NewItem {
        switch navigation.front {
        case .vault:
            return NewItem(kind: .credential, isEnabled: store.phase == .ready)
        case .project(let project):
            return NewItem(kind: .environment, isEnabled: project.permissions.canChange && !projects.isChanging)
        case .secrets(let project, let environment, _):
            let isListed = secrets.phase(of: environment.id) == .ready
            return NewItem(
                kind: .secret, isEnabled: isListed && project.permissions.canChange && !projects.isChanging
            )
        case .pending, .projectsFailed:
            // Nothing is listed yet. The title is the one that the saved place will have.
            if case .project = navigation.place { return NewItem(kind: .environment, isEnabled: false) }
            return NewItem(kind: .secret, isEnabled: false)
        }
    }

    /// Opens the sheet for a new row of the list in front, or starts unlocking when the app is locked.
    func createNewItem() {
        showMainWindow()
        guard store.isUnlocked else {
            unlock()
            return
        }
        guard newItem.isEnabled else { return }
        switch navigation.front {
        case .vault:
            router.present(.newCredential)
        case .project(let project):
            router.present(.newEnvironment(in: project.id))
        case .secrets(_, let environment, let folder):
            router.present(.newSecret(in: environment.id, folder: folder?.id))
        case .pending, .projectsFailed:
            break
        }
    }

    func select(_ section: VaultSection) {
        showMainWindow()
        navigation.select(.vault(section), revealing: true)
    }

    /// Reloads what is on screen: the vault's list and its open item, the projects, the list or
    /// the page in front, an open history and the account. Starts unlocking when locked.
    func reload() {
        guard store.isUnlocked else {
            unlock()
            return
        }
        store.noteActivity()
        if !showsLists {
            // The session ended and both stores are empty. The projects and the account follow
            // when the vault's list says that the CLI works again (`followVaultList`).
            feedback.closeStackFailure()
            // A sign-in that failed has its line in the store. One that waits goes on.
            if case .failed = store.signIn { store.cancelSignIn() }
            if case .failed = store.deviceUnlock { store.cancelDeviceUnlock() }
            Task { await store.reload() }
            return
        }
        Task {
            await store.reload()
            if let id = browser.selection { await store.loadDetail(for: id) }
        }
        Task { await reloadProjects() }
        Task { await projects.reloadAccount() }
    }

    /// The environment in front has to be in the new project list before its secrets are asked for.
    private func reloadProjects() async {
        await projects.reloadProjects()
        switch navigation.front {
        case .secrets(let project, let environment, _):
            await projects.reloadSecrets(in: environment.id)
            await reloadAccess(of: project.id)
        case .project(let project):
            await reloadPage(of: project)
        case .vault, .pending, .projectsFailed:
            break
        }
        if let ref = projects.history?.ref { await projects.loadHistory(of: ref) }
    }

    /// What the project's page in front shows beside the project list.
    private func reloadPage(of project: Project) async {
        switch navigation.selectedPart(of: project) {
        case .general, .environment:
            await projects.reloadRotation(ofProject: project.id)
            await reloadAccess(of: project.id)
        case .collaborators:
            await projects.reloadPeople(ofProject: project.id)
        case .serviceAccounts:
            await projects.reloadServiceAccounts(ofProject: project.id)
        }
    }

    /// The requests and grants, where the window has asked for them. A project that lists none,
    /// and a CLI that reports no protection, were never asked.
    private func reloadAccess(of id: Project.ID) async {
        guard projects.access[id] != nil else { return }
        await projects.reloadAccess(ofProject: id)
    }

    /// A request arrives without the app. Coming back to the window loads the requests and grants
    /// of the project in front again, at most once a minute.
    private func reloadAccessOnActivation() {
        guard store.isUnlocked, showsLists, mainWindow.isOpen, !projects.isChanging else { return }
        let id: Project.ID
        switch navigation.front {
        case .project(let project): id = project.id
        case .secrets(let project, _, _): id = project.id
        case .vault, .pending, .projectsFailed: return
        }
        guard projects.access[id]?.state == .ready else { return }
        let now = Date()
        if let last = accessReloadedOnActivation, now.timeIntervalSince(last) < 60 { return }
        accessReloadedOnActivation = now
        Task { await projects.reloadAccess(ofProject: id) }
    }

    private func followActivation() {
        activationObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.reloadAccessOnActivation() }
        }
    }

    func unlock() {
        Task { await store.unlock() }
    }

    /// Whether the window has lists to show.
    var showsLists: Bool { store.phase.showsLists }

    // MARK: The CLI's session

    /// One change runs at a time. A step of the CLI's session waits for another step, for a
    /// change of the vault and for a change of a project, as the store would refuse it meanwhile.
    var isSessionFree: Bool {
        !(store.isUnlockingCLI || store.isCreatingPassword || store.isSigningOut || store.isSaving
            || projects.isChanging || recovery.isChanging)
    }

    /// Opens a sheet of the main window from Settings, whose own window has none.
    func present(_ sheet: WindowRouter.Sheet) {
        guard showsLists else { return }
        showMainWindow()
        router.present(sheet)
    }

    /// After the first master password: without a recovery code nobody can help a person who forgets it. Nothing
    /// opens when the CLI has no recovery codes, or when the account has one.
    func offerRecoveryCode() async {
        let lockCount = store.lockCount
        await recovery.load()
        guard store.lockCount == lockCount, showsLists,
              let status = recovery.status, status.canUnlock, status.codeCreatedAt == nil else { return }
        router.present(.recoveryCode)
    }

    /// After the recovery code has unlocked the CLI: whoever needed it has lost the master password.
    func offerNewPassword() async {
        let lockCount = store.lockCount
        await store.reload()
        guard store.lockCount == lockCount, showsLists else { return }
        router.present(.resetPassword)
    }

    /// What the line under the locked stack's controls says is about the attempt before.
    func closeUnlockFailure() {
        feedback.closeStackFailure()
        if case .failed = store.deviceUnlock { store.cancelDeviceUnlock() }
    }

    /// The client of the trusted file, for the CLI's own telemetry setting. Nil while no file is
    /// trusted. Settings gets the client that the stores use, and no way to run anything else.
    var telemetry: (any TelemetryClient)? { makeClient() }

    func openDashboard() {
        guard let url = URL(string: "https://withrelic.com/dashboard") else { return }
        NSWorkspace.shared.open(url)
    }

    // MARK: Search and Esc

    /// The search text of the list in front.
    var searchText: String {
        get { isVaultInFront ? browser.query : secrets.query }
        set {
            if isVaultInFront { browser.query = newValue } else { secrets.query = newValue }
        }
    }

    /// Whether the list in front has rows to search in.
    var canSearch: Bool {
        switch navigation.front {
        case .vault: store.phase == .ready
        case .secrets(_, let listed, _): secrets.phase(of: listed.id) == .ready
        case .pending, .projectsFailed, .project: false
        }
    }

    private var isVaultInFront: Bool {
        if case .vault = navigation.front { true } else { false }
    }

    /// Esc in the window closes one thing, the nearest first. False when there was nothing to close.
    func closeNearest() -> Bool {
        if case .shown(.version, _) = projects.values.state {
            projects.values.hide()
        } else if feedback.notice != nil {
            feedback.closeNotice()
        } else if canSearch, !searchText.isEmpty {
            searchText = ""
        } else if secrets.selectedVersion != nil {
            secrets.selectedVersion = nil
        } else {
            return false
        }
        return true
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

    /// Another place starts with nothing shown: no value, no history, no search text, no notice.
    /// `keepsQuery` is for a search that moves to a wider list, where the selection stays too.
    private func placeDidChange(keepsQuery: Bool) {
        projects.values.hide()
        secrets.closeHistory()
        if !keepsQuery {
            browser.query = ""
            secrets.query = ""
            secrets.selection = nil
        }
        feedback.closeNotice()
    }

    /// Observation reports one change, before it happens, so this registers again after each lock.
    /// The count also goes up when the session ends, which closes sheets and wipes drafts as a lock does.
    private func clearSessionOnLock() {
        withObservationTracking {
            _ = store.lockCount
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                self?.clearSession()
                self?.clearSessionOnLock()
            }
        }
    }

    private func clearSession() {
        router.closeAll()
        feedback.reset()
        actions.reset()
        browser.reset()
        secrets.reset()
        navigation.sessionDidEnd()
    }

    /// The projects and the account load beside the vault's list, whoever unlocked: this window
    /// or the palette.
    private func loadProjectsOnUnlock() {
        withObservationTracking {
            _ = store.isUnlocked
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.store.isUnlocked { self.loadProjectsAndAccount() }
                self.loadProjectsOnUnlock()
            }
        }
    }

    /// The selected place follows the project list, whether or not the sidebar is on screen.
    private func followProjects() {
        withObservationTracking {
            _ = projects.state
            _ = projects.projects
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                self?.navigation.reconcile()
                self?.followProjects()
            }
        }
    }

    /// A removal or a rotation that the app locked over, and that the lists say didn't happen. The
    /// command went on without the window, so the notice comes wherever the person is by then.
    private func followUnfinishedChanges() {
        withObservationTracking {
            _ = projects.unfinished
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                self?.showUnfinishedChange()
                self?.followUnfinishedChanges()
            }
        }
    }

    /// The notice is over the main window's lists. The palette unlocks the app too, with that
    /// window closed. The store then keeps the case until the window opens, so that a person who
    /// wasn't removed after all doesn't go unnoticed.
    private func showUnfinishedChange() {
        guard mainWindow.isOpen, showsLists, let change = projects.unfinished else { return }
        actions.showUnfinished(change)
    }

    /// The first time an executable is asked in a run of the app, the projects and the account
    /// wait for the vault's list. macOS can ask about the CLI's keychain item, and three commands
    /// at once would have it ask three times. Once the list has answered they load beside it.
    /// `followVaultList` calls this again when the list answers.
    private func loadProjectsAndAccount() {
        guard let executable = settings.trustedExecutable?.sha256 else { return }
        if vaultListHasAnswered { answeringExecutable = executable }
        guard answeringExecutable == executable else { return }
        Task { await projects.loadProjects() }
        Task { await projects.loadAccount() }
    }

    /// The CLI ran and the lists are still there: the vault's list loaded, or it failed for a
    /// reason that is not about the session.
    private var vaultListHasAnswered: Bool {
        switch store.phase {
        case .ready: true
        case .failed(let error): !error.isAboutSession
        case .needsSetup, .locked, .authenticating, .loading: false
        }
    }

    /// Loads the projects and the account whenever the vault's list has answered and they are not
    /// there: after the first answer of an executable, and when the lists come back after a
    /// sign-in, a master password or a reload. This is the one place that notices it, whoever
    /// loaded the list. A project store that is loading or loaded is left alone, so nothing is
    /// asked twice.
    private func followVaultList() {
        withObservationTracking {
            _ = store.phase
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.vaultListHasAnswered, self.projects.state == .idle { self.loadProjectsAndAccount() }
                self.followVaultList()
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

extension VaultStore.Phase {
    /// Whether the window has lists to show. A failed vault list keeps them when the projects can
    /// still work: only an error about the session takes them away.
    var showsLists: Bool {
        switch self {
        case .ready, .loading: true
        case .failed(let error): !error.isAboutSession
        case .needsSetup, .locked, .authenticating: false
        }
    }
}

/// The command behind the toolbar's "+" and the File menu's first item.
struct NewItem: Equatable {
    enum Kind {
        case credential
        case environment
        case secret
    }

    let kind: Kind
    let isEnabled: Bool

    var title: String {
        switch kind {
        case .credential: "New Credential"
        case .environment: "New Environment"
        case .secret: "New Secret"
        }
    }
}
