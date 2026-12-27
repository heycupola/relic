import SwiftUI

/// One command of a context menu or a "More" menu.
struct MenuEntry: Identifiable {
    let title: String
    /// False for what the person may not do here at all. Such an entry is left out.
    var isAllowed = true
    /// False for what can't be done right now, such as a change while another one runs.
    var isEnabled = true
    let perform: @MainActor () -> Void

    var id: String { title }

    /// Copies a command for Terminal. A copy changes nothing, so it is enabled while a change runs. Left out
    /// when the command can't be written.
    @MainActor
    static func copyCommand(_ title: String, _ command: String?, isAllowed: Bool = true,
                            toast: String = "Copied command", with actions: ProjectActions) -> MenuEntry {
        MenuEntry(title: title, isAllowed: isAllowed && command != nil) {
            guard let command else { return }
            actions.copyCommand(command, toast: toast)
        }
    }

    /// The same command after something else, such as selecting the row that the menu belongs to.
    func after(_ first: @escaping @MainActor () -> Void) -> MenuEntry {
        let perform = perform
        return MenuEntry(title: title, isAllowed: isAllowed, isEnabled: isEnabled) {
            first()
            perform()
        }
    }
}

/// The entries of a context menu or a "More" menu, in groups with a divider between them.
/// What the person may not use is left out, and a group that ends up empty takes its divider along.
struct MenuEntries: View {
    private let groups: [[MenuEntry]]

    init(_ groups: [[MenuEntry]]) {
        self.groups = groups.map { $0.filter(\.isAllowed) }.filter { !$0.isEmpty }
    }

    var isEmpty: Bool { groups.isEmpty }

    var body: some View {
        ForEach(groups.indices, id: \.self) { index in
            if index > 0 {
                Divider()
            }
            ForEach(groups[index]) { entry in
                Button(entry.title, action: entry.perform)
                    .disabled(!entry.isEnabled)
            }
        }
    }
}
