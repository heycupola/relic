import RelicDesktopCore
import SwiftUI

/// The machines that read a project: its service accounts, each with the start of its token,
/// its expiry, its last use and the pipelines it is tied to. A token itself is never here. It is
/// shown once, in the sheet that creates the account.
struct ServiceAccountsPage: View {
    let environment: AppEnvironment
    let project: Project
    let now: Date

    var body: some View {
        let accounts = environment.projects.serviceAccounts[project.id]
        let projectID = project.id
        Form {
            Section {
                rows(accounts)
            } header: {
                header(isLoaded: accounts?.state == .ready)
            } footer: {
                // A CLI that can't list the accounts can't create one either, so there is nothing to explain.
                if accounts?.state != .failed(.unsupportedCLI) {
                    Text("A service account’s token lets CI read this project’s secrets. It can’t read a protected environment.")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                        .textCase(nil)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
        .task(id: projectID) {
            // The arrow keys pass over rows of the project's list. Only one that stays selected asks the CLI.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await environment.projects.loadServiceAccounts(ofProject: projectID)
        }
    }

    private func header(isLoaded: Bool) -> some View {
        let name = project.name.display
        var new = ProjectCommands(environment: environment, project: project).newServiceAccount("New…")
        if !isLoaded { new.isEnabled = false }
        return DetailHeader(
            symbol: "cpu",
            title: "Service Accounts",
            subtitle: name,
            subtitleHelp: name,
            spokenText: "Service accounts of \(name)",
            trailing: new,
            trailingSpoken: "New Service Account"
        )
    }

    @ViewBuilder
    private func rows(_ accounts: ProjectStore.ServiceAccounts?) -> some View {
        switch accounts?.state {
        case .ready?:
            let listed = accounts?.accounts ?? []
            if listed.isEmpty {
                Text("No service accounts")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(listed) { account in
                    ServiceAccountRow(environment: environment, project: project, account: account, now: now)
                }
            }
        case .failed(.unsupportedCLI)?:
            // An older CLI has these commands without `--json`. The app can't know that before it
            // asks, and asking again would change nothing, so the row has no "Try Again".
            outdatedRow
        case .failed(let error)?:
            FailureBox(title: "Service accounts didn’t load", message: error.brief, fillsRow: true) {
                let projectID = project.id
                Task { await environment.projects.reloadServiceAccounts(ofProject: projectID) }
            }
        case .idle?, .loading?, nil:
            // Until the store has heard of the list, it is on its way.
            SkeletonRow(upper: 118, lower: 232, label: "Loading service accounts")
            SkeletonRow(upper: 96, lower: 204)
            SkeletonRow(upper: 134, lower: 216)
        }
    }

    private var outdatedRow: some View {
        let error = VaultError.unsupportedCLI
        return VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: error.title)
                .font(RelicTheme.labelFont)
                .foregroundStyle(Color.primary)
            Text(verbatim: error.brief)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// One service account. The second line holds what a person checks before they revoke one: which
/// token it is, whether it still works and whether anything uses it.
private struct ServiceAccountRow: View {
    let environment: AppEnvironment
    let project: Project
    let account: ServiceAccount
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    private enum Tone {
        case quiet
        case warning
        case error
    }

    var body: some View {
        let expiry = expiry
        let lastUse = lastUse
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: account.name)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                HStack(spacing: 4) {
                    Text(verbatim: "\(account.tokenPrefix)… ·")
                        .font(RelicTheme.monoDataFont)
                        .foregroundStyle(.secondary)
                    Text(verbatim: expiry.text)
                        .foregroundStyle(color(of: expiry.tone))
                        // The prefix and the last use are cut before the words about the expiry.
                        .layoutPriority(1)
                    Text(verbatim: "· \(lastUse)")
                        .foregroundStyle(.secondary)
                }
                .font(RelicTheme.metaFont)
                .lineLimit(1)
                if let trust = account.trust {
                    trustLine(trust)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .help(account.name)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spoken(expiry: expiry.text, lastUse: lastUse)))
            revokeButton
        }
    }

    // MARK: Lines

    /// Within 30 days the date gives way to how long is left, in whole days: "in 1 week" would
    /// hide up to six of them.
    private var expiry: (text: String, tone: Tone) {
        guard let date = account.expiresAt else { return ("No expiration", .quiet) }
        if date <= now { return ("Expired \(VaultFormat.shortDay(date, now: now))", .error) }
        let days = Int(date.timeIntervalSince(now) / 86_400)
        if days > 30 { return ("Expires \(VaultFormat.day(date))", .quiet) }
        if days >= 1 { return ("Expires in \(Plural.count(days, "day"))", .warning) }
        return ("Expires \(VaultFormat.relative(date, to: now))", .warning)
    }

    private var lastUse: String {
        account.lastUsedAt.map { "Last used \(VaultFormat.moment($0, now: now))" } ?? "Never used"
    }

    private func color(of tone: Tone) -> Color {
        switch tone {
        case .quiet: Color.secondary
        case .warning: RelicTheme.warning(for: colorScheme)
        case .error: RelicTheme.error(for: colorScheme)
        }
    }

    /// Where the token works. An issuer that the app doesn't know is shown as the server has it,
    /// with the subject that it has to name.
    @ViewBuilder
    private func trustLine(_ trust: ServiceAccountTrust) -> some View {
        let text = Self.words(for: trust)
        switch trust {
        case .gitHub, .gitLab:
            Text(verbatim: text)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(text)
        case .other:
            Text(verbatim: text)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(text)
        }
    }

    private static func words(for trust: ServiceAccountTrust) -> String {
        switch trust {
        case .gitHub(let repository, let branch):
            "GitHub Actions · \(repository) · \(branch ?? "all branches")"
        case .gitLab(let project, let branch):
            "GitLab CI · \(project) · \(branch ?? "all branches")"
        case .other(let issuer, let subject):
            "\(issuer) · \(subject)"
        }
    }

    private func spoken(expiry: String, lastUse: String) -> String {
        var parts = [account.name, Self.inSentence(expiry), Self.inSentence(lastUse)]
        if let trust = account.trust {
            parts.append(Self.words(for: trust).replacingOccurrences(of: " · ", with: ", "))
        }
        return parts.joined(separator: ", ")
    }

    /// A line as a part of what VoiceOver says, where only its first letter is a small one.
    private static func inSentence(_ line: String) -> String {
        line.prefix(1).lowercased() + line.dropFirst()
    }

    // MARK: Revoke

    /// Enabled without a plan too: it takes access away.
    private var revokeButton: some View {
        let isRevoking = environment.actions.busy == .revokingServiceAccount(account.id)
        return Button {
            if !isRevoking { environment.actions.askToRevoke(account, in: project) }
        } label: {
            BusyLabel(
                title: "Revoke…", isBusy: isRevoking, shape: .bits, size: 14, dotColor: .secondary,
                busyLabel: "Revoking \(account.name)"
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRevoking && environment.projects.isChanging)
        .accessibilityLabel(Text(verbatim: isRevoking ? "Revoking \(account.name)" : "Revoke \(account.name)"))
    }
}
