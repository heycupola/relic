import AppKit
import RelicDesktopCore
import SwiftUI

/// The bottom of the sidebar: who is signed in and on which plan, and the dots of a reload. It is
/// always there at one height, so neither the account nor the dots move the rows.
struct AccountBar: View {
    static let height: CGFloat = 40

    let environment: AppEnvironment

    var body: some View {
        HStack(spacing: 6) {
            if let account = environment.projects.account {
                menu(for: account)
                PlanBadge(plan: account.plan)
            }
            Spacer(minLength: 0)
            if isReloading {
                DotSpinner(shape: .bits, size: 16, label: "Reloading")
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.leading, 18)
        .padding(.trailing, 12)
        .frame(height: Self.height)
        // Rows scroll under the bar, so it needs the sidebar's own background to hide them.
        .background(SidebarMaterial())
    }

    private func menu(for account: Account) -> some View {
        Menu {
            Button("Open Dashboard") {
                if let url = URL(string: "https://withrelic.com/dashboard") { NSWorkspace.shared.open(url) }
            }
        } label: {
            Label {
                Text(verbatim: account.email)
                    .font(RelicTheme.metaFont)
                    .lineLimit(1)
                    .truncationMode(.middle)
            } icon: {
                Image(systemName: "person.crop.circle")
                    .font(.system(size: 15))
            }
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityLabel(Text(verbatim: "\(account.email), plan \(PlanBadge.title(of: account.plan)). Account menu."))
    }

    /// Any list that loads again while its rows are on screen, and a change that no row shows.
    private var isReloading: Bool {
        let store = environment.store
        let projects = environment.projects
        if store.isRefreshing, store.phase == .ready { return true }
        if projects.isRefreshing, projects.state == .ready { return true }
        if case .restoringDeleted = environment.actions.busy { return true }
        if case .secrets(_, let listed, _) = environment.navigation.front,
           let content = projects.contents[listed.id], content.isRefreshing, content.state == .ready {
            return true
        }
        return false
    }
}

/// The plan beside the account. It is the one badge that stands for the normal state.
private struct PlanBadge: View {
    let plan: String

    var body: some View {
        Text(verbatim: Self.title(of: plan))
            .font(.system(size: 10.5))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .padding(.horizontal, 5)
            .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(.separator, lineWidth: 1))
            .fixedSize()
            .accessibilityHidden(true)
    }

    /// The CLI's word with a capital first letter: "Pro", "Pro trial", "Team", "No plan".
    static func title(of plan: String) -> String {
        plan.prefix(1).uppercased() + plan.dropFirst()
    }
}

/// The material that the system draws behind a sidebar. SwiftUI's materials blend with the
/// window's content and would show as a band of another colour.
private struct SidebarMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .sidebar
        view.blendingMode = .behindWindow
        view.state = .followsWindowActiveState
        return view
    }

    func updateNSView(_ view: NSVisualEffectView, context: Context) {}
}
