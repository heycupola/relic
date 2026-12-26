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

    var edit: MenuEntry {
        MenuEntry(title: "Edit…", isEnabled: isFree) {
            environment.router.present(.editItem(item.id))
        }
    }

    /// The sheet offers the item's fields, which are there once its page has loaded.
    var link: MenuEntry {
        var hasFields = false
        if case .loaded? = environment.store.details[item.id] { hasFields = true }
        return MenuEntry(title: "Link to Environment…", isEnabled: isFree && hasFields) {
            environment.router.present(.linkItem(item.id))
        }
    }

    func expiration(_ title: String = "Expiration…") -> MenuEntry {
        MenuEntry(title: title, isAllowed: tracksExpiry, isEnabled: isFree) {
            environment.router.present(.itemExpiry(item.id))
        }
    }

    var delete: MenuEntry {
        MenuEntry(title: "Delete…", isEnabled: isFree) {
            environment.actions.askToDelete(item)
        }
    }

    /// "More" in the item's header. "Set Expiration…" is there while the page has no row for a date.
    var moreMenu: [[MenuEntry]] {
        var changes = [edit, link]
        if !hasExpiryRow { changes.append(expiration("Set Expiration…")) }
        return [changes, [delete]]
    }
}
