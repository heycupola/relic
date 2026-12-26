import RelicDesktopCore
import SwiftUI

/// The line that opens and closes a secret's history, with the two buttons that act on the
/// selected version while it is open. It stands under the last group as that group's footer, so
/// it is at the same place open and closed.
struct SecretHistoryHeader: View {
    let environment: AppEnvironment
    let context: SecretContext

    private var secrets: SecretsModel { environment.secrets }

    var body: some View {
        let isOpen = secrets.isHistoryOpen
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Button {
                    secrets.toggleHistory(of: context.ref)
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: isOpen ? "chevron.down" : "chevron.right")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(Color.secondary)
                            .frame(width: 10)
                        Text("History")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Color.primary)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(isOpen ? "expanded" : "collapsed")
                Spacer(minLength: 8)
                if isOpen {
                    showValueButton
                    restoreButton
                }
            }
            .controlSize(.small)
            // As high closed as open, so the buttons arrive in space that was there.
            .frame(height: 22)
            if isOpen, case .failed(let error)? = history?.state {
                FailureBox(title: "History didn’t load", message: error.brief) {
                    Task { await environment.projects.loadHistory(of: context.ref) }
                }
            }
        }
        .textCase(nil)
        // With the form's own space above a footer, about 22 points under the group.
        .padding(.top, 12)
    }

    /// The open history, when it is this secret's.
    private var history: ProjectStore.History? {
        guard let history = environment.projects.history, history.ref == context.ref else { return nil }
        return history
    }

    /// The selected version, when it is an earlier one. The Value group holds the current one.
    private var target: Int? {
        guard let selected = secrets.selectedVersion, case .loaded(let loaded)? = history?.state,
              loaded.versions.contains(where: { $0.version == selected && !$0.isCurrent }) else { return nil }
        return selected
    }

    private var showValueButton: some View {
        let wait = showWait
        let barrier = valueBarrier
        return Button {
            if let target { environment.actions.showVersion(target, of: context) }
        } label: {
            BusyLabel(
                title: "Show Value",
                isBusy: wait != nil,
                shape: wait?.shape ?? .atom,
                size: 14,
                dotColor: .secondary,
                busyLabel: wait?.label ?? ""
            )
        }
        .disabled(target == nil || barrier != nil)
        .modifier(OptionalHelp(text: barrier))
    }

    /// Why no earlier value can be shown. Nil when one can: an old value needs what the current one needs.
    private var valueBarrier: String? {
        let name = context.environment.name.display
        if let barrier = context.valueBarrier { return barrier.sentence(environment: name) }
        switch environment.projects.readAccess(to: context.ref) {
        case .open, .granted: return nil
        case .checking, .unknown, .none, .requested: return "\(name) is protected. Request access to show old values."
        }
    }

    /// What runs between "Show Value" and the popover.
    private var showWait: SecretValueBox.Wait? {
        switch environment.projects.values.state {
        case .authenticating(.showVersion(_, context.ref)): .touchID
        case .loading(.showVersion(_, context.ref)): .decrypting
        default: nil
        }
    }

    private var restoreButton: some View {
        let isRestoring = environment.actions.busy == .restoringVersion(context.ref)
        let mayRestore = context.project.permissions.canChange
        return Button {
            if !isRestoring, let target { environment.actions.askToRestore(version: target, of: context) }
        } label: {
            BusyLabel(
                title: "Restore…", isBusy: isRestoring, shape: .bits, size: 14, dotColor: .secondary,
                busyLabel: "Restoring"
            )
        }
        .disabled(!isRestoring && (target == nil || !mayRestore || environment.projects.isChanging))
    }
}
