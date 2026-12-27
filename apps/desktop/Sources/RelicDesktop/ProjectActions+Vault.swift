import Foundation
import RelicDesktopCore

/// A vault item's fields behind "Show" and "Copy", and its two changes that have no sheet:
/// delete and unlink.
extension ProjectActions {
    // MARK: Fields

    /// "Show", or "Hide" while this field is shown. One value is on screen in the whole app.
    func toggleField(_ field: VaultFieldRef) {
        if case .shown(.field(field, _), _) = store.values.state {
            store.values.hide()
            return
        }
        Task {
            await store.values.showField(field)
            noteRefusal(of: field)
        }
    }

    /// Copies without showing. A failure is in the well of the item's Fields group.
    func copyField(_ field: VaultFieldRef) {
        Task {
            if await store.values.copyField(field) {
                feedback.showToast("Copied \(field.field) · clears in 30 seconds")
            } else {
                noteRefusal(of: field)
            }
        }
    }

    /// A CLI that can't hand a field to the app says so only after the person has answered the
    /// question. Once is enough: from then on the page offers the command for Terminal.
    private func noteRefusal(of field: VaultFieldRef) {
        guard case .failed(let request, .unsupportedCLI) = store.values.state, request.field == field else { return }
        fieldsNeedTerminal = true
        store.values.hide()
    }

    /// A command for Terminal: `relic vault reveal`, `run`, `shell` or `connect`. It holds no value.
    func copyCommand(_ command: String, toast: String = "Copied command") {
        Pasteboard.copyText(command)
        feedback.showToast(toast)
    }

    /// For when an item's page leaves the screen: the search or a reload has taken it away while
    /// its row stays selected. What comes back later starts hidden.
    func closeFields(of id: VaultItem.ID) {
        let field: VaultFieldRef? = switch store.values.state {
        case .shown(.field(let field, _), _): field
        case .authenticating(let request), .loading(let request), .failed(let request, _): request.field
        case .hidden, .shown: nil
        }
        if field?.itemID == id { store.values.hide() }
    }

    // MARK: Delete

    func askToDelete(_ item: VaultItem) {
        let links: String = switch item.linkCount {
        case 0: ""
        case 1: " Its link goes too."
        default: " Its \(item.linkCount.formatted()) links go too."
        }
        router.ask(WindowAlert(
            title: "Delete “\(item.name)”?",
            message: "This can’t be undone.\(links)",
            confirmation: .init(title: "Delete", isDestructive: true, action: .deleteItem(item.id, name: item.name))
        ))
    }

    /// There is no undo: the app never held the values.
    func deleteItem(_ id: VaultItem.ID, name: String) async {
        let next = neighbour(ofItem: id)
        switch await run(.deletingItem(id), { try await self.vault.delete(id) }) {
        case .success?:
            if browser.selection == id { browser.selection = next }
            feedback.showToast("Deleted \(name)")
        case .failure(let error)?:
            feedback.show(Notice(title: "\(name) wasn’t deleted", error: error))
        case nil:
            break
        }
    }

    /// The row after an item, or the one before it when it is the last. It takes the selection
    /// when the item is deleted.
    private func neighbour(ofItem id: VaultItem.ID) -> VaultItem.ID? {
        let rows = VaultBrowser.items(
            in: vault.items, of: browser.section, matching: browser.query, sortedBy: browser.sort, now: Date()
        ).map(\.id)
        guard let index = rows.firstIndex(of: id) else { return nil }
        if index + 1 < rows.count { return rows[index + 1] }
        return index > 0 ? rows[index - 1] : nil
    }

    // MARK: Unlink

    /// Acts at once: it deletes no value, and "Link to Environment…" brings the link back.
    func unlink(_ link: VaultLink, of id: VaultItem.ID) {
        let variable = link.variable
        Task {
            switch await run(.unlinking(link, of: id), { try await self.vault.unlink(link, of: id) }) {
            case .success?:
                feedback.showToast("Unlinked \(variable)")
            case .failure(let error)?:
                feedback.show(Notice(title: "\(variable) wasn’t unlinked", error: error))
            case nil:
                break
            }
        }
    }
}
