import RelicDesktopCore

/// The two commands of the account, as the account bar's menu and the Relic Desktop menu offer
/// them. Both wait while another change runs.
@MainActor
struct SessionCommands {
    let environment: AppEnvironment

    /// The sheet is attached to the split view, so the command needs the lists. A CLI without a
    /// session couldn't change the password either.
    var changePassword: MenuEntry {
        MenuEntry(title: "Change Master Password…", isEnabled: environment.showsLists && environment.isSessionFree) {
            environment.router.present(.changePassword)
        }
    }

    var signOut: MenuEntry {
        MenuEntry(title: "Sign Out…", isEnabled: canSignOut && environment.isSessionFree) {
            environment.actions.askToSignOut()
        }
    }

    /// In every phase after the first run, also in front of a full-window state: a person in
    /// front of "The CLI is locked" can still leave the account. Not while the app is locked.
    private var canSignOut: Bool {
        let store = environment.store
        guard store.isUnlocked else { return false }
        switch store.phase {
        case .loading, .ready, .failed: break
        case .needsSetup, .locked, .authenticating: return false
        }
        // A sign-in that is under way would bring the session back right after.
        switch store.signIn {
        case .starting, .waiting, .finishing: return false
        case .idle, .failed: return true
        }
    }
}
