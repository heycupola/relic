import RelicDesktopCore

/// What can be done with a vault item, as the menus and its page offer it (see `ProjectCommands`).
/// The vault is the person's own, so nothing here depends on a permission.
@MainActor
struct VaultItemCommands {
    let environment: AppEnvironment
    let item: VaultItem

    /// One change of the vault runs at a time.
    private var isFree: Bool { !environment.store.isSaving }

    /// Files and notes track no date. A CLI that doesn't report dates has no command to set one.
    private var tracksExpiry: Bool {
        item.expiry != nil && !["file", "note"].contains(item.kindRawValue)
    }

    /// True when the page has an "Expires" row, which then carries "Change…".
    var hasExpiryRow: Bool {
        guard let expiry = item.expiry else { return false }
        return expiry.date != nil || expiry.certificateUnreadable
    }

    var copyReference: MenuEntry {
        MenuEntry(title: "Copy Reference") {
            environment.browser.copyReference(of: item)
        }
    }

    /// `relic connect` opens a session with a database or a server in Terminal.
    var copyConnect: MenuEntry {
        .copyCommand("Copy Connect Command", TerminalCommand.connect(toItem: item.id),
                     isAllowed: ["database", "ssh"].contains(item.kindRawValue), with: environment.actions)
    }

    var edit: MenuEntry {
        MenuEntry(title: "Edit…", isEnabled: isFree) {
            environment.router.present(.editItem(item.id))
        }
    }

    /// Whether the item's page has loaded: it names the fields, and says whether a date was set.
    private var isLoaded: Bool {
        if case .loaded? = environment.store.details[item.id] { return true }
        return false
    }

    /// The sheet offers the item's fields.
    var link: MenuEntry {
        MenuEntry(title: "Link to Environment…", isEnabled: isFree && isLoaded) {
            environment.router.present(.linkItem(item.id))
        }
    }

    /// The list's date of a certificate can be the certificate's own end, which nobody can remove.
    /// Only the loaded page says which it is.
    func expiration(_ title: String = "Expiration…") -> MenuEntry {
        let isKnown = item.kindRawValue != "certificate" || isLoaded
        return MenuEntry(title: title, isAllowed: tracksExpiry, isEnabled: isFree && isKnown) {
            environment.router.present(.itemExpiry(item.id))
        }
    }

    var delete: MenuEntry {
        MenuEntry(title: "Delete…", isEnabled: isFree) {
            environment.actions.askToDelete(item)
        }
    }

    /// The context menu of the item's row.
    var contextMenu: [[MenuEntry]] {
        [[copyReference, copyConnect], [edit, link, expiration()], [delete]]
    }

    /// "More" in the item's header. "Set Expiration…" is there while the page has no row for a date.
    var moreMenu: [[MenuEntry]] {
        var changes = [edit, link]
        if !hasExpiryRow { changes.append(expiration("Set Expiration…")) }
        return [[copyConnect], changes, [delete]]
    }
}
