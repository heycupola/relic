import AppKit
import RelicDesktopCore
import SwiftUI

/// The bottom of the sidebar: who is signed in and on which plan, the account's menu, and the
/// dots of a reload, an export or a sign-out. It is always there at one height, so neither the account nor
/// the dots move the rows.
struct AccountBar: View {
    static let height: CGFloat = 40

    let environment: AppEnvironment

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        // The plan's numbers come in the same load as the account, so the sign appears with it.
        let grace = environment.projects.limits?.graceDaysRemaining.map { Self.graceSentence(daysRemaining: $0) }
        HStack(spacing: 6) {
            if let account = environment.projects.account {
                menu(for: account, grace: grace)
                if let grace {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.system(size: 12))
                        .foregroundStyle(RelicTheme.warning(for: colorScheme))
                        .help(grace)
                        .accessibilityLabel(Text(verbatim: grace))
                }
                PlanBadge(plan: account.plan)
            }
            Spacer(minLength: 0)
            if environment.store.isSigningOut {
                DotSpinner(shape: .bits, size: 16, label: "Signing out")
                    .foregroundStyle(.secondary)
            } else if isExporting {
                DotSpinner(shape: .bits, size: 16, label: "Exporting")
                    .foregroundStyle(.secondary)
            } else if isReloading {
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

    private func menu(for account: Account, grace: String?) -> some View {
        let session = SessionCommands(environment: environment)
        return Menu {
            if let grace {
                // Says what the sign beside the menu stands for. It can't be chosen.
                Button(grace) {}
                    .disabled(true)
            }
            Button("Open Dashboard") { environment.openDashboard() }
            Divider()
            MenuEntries([
                [session.changePassword, session.recoveryCode, session.approveDevice],
                [session.allowedEmails, session.environmentShares],
                [session.signOut],
            ])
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

    /// What the end of a plan means and when, from the days that the grace period has left.
    private static func graceSentence(daysRemaining days: Int) -> String {
        let lead = "Pro has ended. Extra projects become read-only"
        switch days {
        case ...0: return "\(lead) today."
        case 1: return "\(lead) tomorrow."
        default: return "\(lead) in \(Plural.count(days, "day"))."
        }
    }

    private var isExporting: Bool {
        if case .exporting = environment.actions.busy { true } else { false }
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
