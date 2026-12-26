import RelicDesktopCore

/// What can be done with a secret, as the menus offer it (see `ProjectCommands`).
@MainActor
struct SecretCommands {
    let environment: AppEnvironment
    let context: SecretContext

    private var permissions: ProjectPermissions { context.project.permissions }
    private var isFree: Bool { !environment.projects.isChanging }
    /// A protected environment and a Mac without device authentication give no value away.
    private var canReadValue: Bool { context.valueBarrier == nil }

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
