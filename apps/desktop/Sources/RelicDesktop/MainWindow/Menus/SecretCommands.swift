import RelicDesktopCore

/// What can be done with a secret, as the menus offer it (see `ProjectCommands`).
@MainActor
struct SecretCommands {
    let environment: AppEnvironment
    let context: SecretContext

    private var permissions: ProjectPermissions { context.project.permissions }
    private var isFree: Bool { !environment.projects.isChanging }
    /// A protected environment without a grant and a Mac without device authentication give no value away.
    private var canReadValue: Bool { environment.actions.canReadValue(of: context) }

    var isValueShown: Bool {
        if case .shown(.value(context.ref, _), _) = environment.projects.values.state { true } else { false }
    }

    /// "Show Value", or "Hide Value" while it is shown.
    var toggleValue: MenuEntry {
        MenuEntry(title: isValueShown ? "Hide Value" : "Show Value", isAllowed: canReadValue) {
            environment.actions.toggleValue(of: context)
        }
    }

    var copyValue: MenuEntry {
        MenuEntry(title: "Copy Value", isAllowed: canReadValue) {
            environment.actions.copyValue(of: context)
        }
    }

    var copyEnvLine: MenuEntry {
        MenuEntry(title: "Copy as KEY=value", isAllowed: canReadValue) {
            environment.actions.copyValue(of: context, as: .envLine)
        }
    }

    var copyKey: MenuEntry {
        MenuEntry(title: "Copy Key") {
            environment.actions.copyKey(of: context.secret)
        }
    }

    /// "Request Access…", or "Override Protection…" when a request waits or nobody could answer
    /// one. Left out where the value can be read, and where nothing is known yet.
    var requestAccess: MenuEntry {
        let ref = context.ref
        switch environment.projects.readAccess(to: ref) {
        case .none(alone: false):
            return MenuEntry(title: "Request Access…", isEnabled: isFree) {
                environment.router.present(.access(ref, .request))
            }
        case .none(alone: true), .requested:
            return MenuEntry(title: "Override Protection…", isEnabled: isFree) {
                environment.router.present(.access(ref, .override))
            }
        case .open, .checking, .unknown, .granted:
            return MenuEntry(title: "Request Access…", isAllowed: false) {}
        }
    }

    var editValue: MenuEntry {
        MenuEntry(title: "Edit Value…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.editValue(context.ref))
        }
    }

    var rotationPolicy: MenuEntry {
        MenuEntry(title: "Rotation Policy…", isAllowed: permissions.canChange, isEnabled: isFree) {
            environment.router.present(.secretRotation(context.ref))
        }
    }

    var delete: MenuEntry {
        MenuEntry(title: "Delete…", isAllowed: permissions.canDelete, isEnabled: isFree) {
            environment.actions.askToDelete(context)
        }
    }

    /// The context menu of the secret's row.
    var contextMenu: [[MenuEntry]] {
        [[copyValue, copyEnvLine, copyKey], [editValue, rotationPolicy], [delete]]
    }

    /// "More" in the secret's header. "Show" and "Copy" stand in the Value group there.
    var moreMenu: [[MenuEntry]] {
        [[editValue, rotationPolicy], [copyKey, copyEnvLine], [delete]]
    }
}
