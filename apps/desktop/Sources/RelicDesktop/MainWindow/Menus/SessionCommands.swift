import RelicDesktopCore

/// The commands of the account, as the account bar's menu and the Relic Desktop menu offer
/// them. All wait while another change runs.
@MainActor
struct SessionCommands {
    let environment: AppEnvironment

    var changePassword: MenuEntry {
        MenuEntry(title: "Change Master Password…", isEnabled: canOpenSheet) {
            environment.router.present(.changePassword)
        }
    }

    var recoveryCode: MenuEntry {
        MenuEntry(title: "Recovery Code…", isEnabled: canOpenSheet) {
            environment.router.present(.recoveryCode)
        }
    }

    var approveDevice: MenuEntry {
        MenuEntry(title: "Approve Another Device…", isEnabled: canOpenSheet) {
            environment.router.present(.approveDevice)
        }
    }

    var allowedEmails: MenuEntry {
        MenuEntry(title: "Allowed Emails…", isEnabled: canOpenSheet) {
            environment.router.present(.allowedEmails)
        }
    }

    /// The person's own key is in there too, so it doesn't wait for a share.
    var environmentShares: MenuEntry {
        MenuEntry(title: "Environment Shares…", isEnabled: canOpenSheet) {
            environment.router.present(.environmentShares)
        }
    }

    var signOut: MenuEntry {
        MenuEntry(title: "Sign Out…", isEnabled: canSignOut && environment.isSessionFree) {
            environment.actions.askToSignOut()
        }
    }

    /// A sheet is attached to the split view, so its command needs the lists. A CLI without a
    /// session couldn't do any of them.
    private var canOpenSheet: Bool {
        environment.showsLists && environment.isSessionFree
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
        // A sign-in that is under way would bring the session back right after. A request to another device
        // belongs to the session.
        for wait in [store.signIn, store.deviceUnlock] {
            switch wait {
            case .starting, .waiting, .finishing: return false
            case .idle, .failed: break
            }
        }
        return true
    }
}
