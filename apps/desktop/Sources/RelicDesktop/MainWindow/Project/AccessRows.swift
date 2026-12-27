import RelicDesktopCore
import SwiftUI

/// The two groups at the end of an environment's page: who asks to read its values, and who may
/// read them now. On a protected environment both are always there. On any other each shows only
/// while a row names the environment, such as a request from outside of the project.
struct AccessGroups: View {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    let now: Date

    private var store: ProjectStore { environment.projects }

    var body: some View {
        let isProtected = listed.isProtected == true
        switch store.access[project.id]?.state {
        case .ready?:
            let rows = store.accessRows(for: listed.id)
            if isProtected || !rows.waiting.isEmpty {
                Section {
                    if rows.waiting.isEmpty {
                        none
                    } else {
                        ForEach(rows.waiting) { request in
                            AccessRequestRow(environment: environment, project: project, request: request, now: now)
                        }
                    }
                } header: {
                    Text("Requests")
                }
            }
            if isProtected || !rows.grants.isEmpty {
                Section {
                    if rows.grants.isEmpty {
                        none
                    } else {
                        ForEach(rows.grants) { grant in
                            AccessGrantRow(environment: environment, project: project, grant: grant, now: now)
                        }
                    }
                } header: {
                    Text("Grants")
                }
            }
        case .failed(let error)?:
            // One box for both groups: one call fills them.
            if isProtected {
                Section {
                    FailureBox(title: "Requests and grants didn’t load", message: error.brief, fillsRow: true) {
                        let projectID = project.id
                        Task { await environment.projects.loadAccess(ofProject: projectID) }
                    }
                }
            }
        case .idle?, .loading?, nil:
            // Until the store has heard of the list, it is on its way.
            if isProtected {
                Section {
                    SkeletonRow(upper: 132, lower: 176, label: "Loading requests and grants")
                } header: {
                    Text("Requests")
                }
                Section {
                    SkeletonRow(upper: 104, lower: 188)
                } header: {
                    Text("Grants")
                }
            }
        }
    }

    private var none: some View {
        Text("None")
            .foregroundStyle(.secondary)
    }
}

/// Who, what and for how long, and the reason when there is one. As high as a person's row at least.
private struct AccessLabel: View {
    let person: String
    /// The person gave the access to themselves.
    var isOverride = false
    let line: AttributedString
    var reason: String?
    var help: String?
    /// The whole row in words, for VoiceOver.
    let spoken: String
    /// What only the pointer would learn otherwise, such as when a request ends.
    var spokenDetail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(verbatim: person)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if isOverride {
                    TagLabel(text: "override")
                        .help("Access without approval, for a reason that every owner got by email.")
                }
            }
            Text(line)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            if let reason {
                Text(verbatim: "“\(reason)”")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    // Two lines can cut a long reason.
                    .help(reason)
            }
        }
        // With the form's own padding, 50 points.
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .modifier(OptionalHelp(text: help))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spoken))
        .accessibilityValue(Text(verbatim: spokenDetail ?? ""))
    }
}

/// A request that waits: somebody else's with "Approve…" and "Deny", the person's own with "Withdraw".
private struct AccessRequestRow: View {
    let environment: AppEnvironment
    let project: Project
    let request: AccessRequest
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let duration = AccessText.duration(request.requestedDuration)
        HStack(spacing: 8) {
            AccessLabel(
                person: AccessText.person(of: request),
                line: AccessText.line(
                    keys: request, rest: "for \(duration)", exceptions: exceptions,
                    warning: RelicTheme.warning(for: colorScheme)
                ),
                reason: request.reason,
                // The line names two keys of more than three. The pointer gets all of them.
                help: [AccessText.shortenedKeys(of: request).map { "\($0)." }, ending].compactMap { $0 }.joined(separator: " "),
                spoken: spoken(duration: duration),
                spokenDetail: ending
            )
            buttons
        }
    }

    /// What an approver should know before they answer.
    private var exceptions: [String] {
        var exceptions: [String] = []
        if request.requester?.isEmailVerified == false { exceptions.append("email not verified") }
        if !request.isFromMember { exceptions.append("not a member") }
        return exceptions
    }

    /// When it was asked, and when it ends without an answer.
    private var ending: String {
        let calendar = Calendar.current
        let end = calendar.isDate(request.endsAt, inSameDayAs: now)
            ? "today at \(request.endsAt.formatted(date: .omitted, time: .shortened))"
            : "on \(VaultFormat.shortDay(request.endsAt, now: now))"
        let asked = request.createdAt.map { "Asked \(VaultFormat.moment($0, now: now)). " } ?? ""
        return "\(asked)It ends \(end) if nobody answers."
    }

    private func spoken(duration: String) -> String {
        let person = AccessText.person(of: request)
        var text = "\(person) \(request.isMine ? "ask" : "asks") for \(AccessText.spokenKeys(of: request)) for \(duration)"
        for exception in exceptions { text += ", \(exception)" }
        text += "."
        if let reason = request.reason { text += " Reason: \(reason)" }
        return text
    }

    @ViewBuilder
    private var buttons: some View {
        let store = environment.projects
        let actions = environment.actions
        let projectID = project.id
        if request.isMine {
            let isRunning = actions.busy == .revokingAccess(request.id)
            Button {
                if !isRunning { actions.withdraw(request, in: projectID) }
            } label: {
                BusyLabel(
                    title: "Withdraw", isBusy: isRunning, shape: .bits, size: 14, dotColor: .secondary,
                    busyLabel: "Withdrawing"
                )
            }
            .controlSize(.small)
            .fixedSize()
            .disabled(!isRunning && store.isChanging)
            .accessibilityLabel(isRunning ? "Withdrawing" : "Withdraw your request")
        } else {
            let isDenying = actions.busy == .denyingAccess(request.id)
            let who = AccessText.person(of: request)
            // The dots stand in the place of both buttons, so the row is as wide.
            HStack(spacing: 8) {
                // Without a plan nobody gets more access. Denying still works.
                Button("Approve…") {
                    environment.router.present(.approveAccess(request.id, in: projectID))
                }
                .disabled(store.isChanging || project.isRestricted == true)
                .accessibilityLabel(Text(verbatim: "Approve \(who)’s request"))
                Button("Deny") {
                    actions.deny(request, in: projectID)
                }
                .disabled(store.isChanging)
                .accessibilityLabel(Text(verbatim: "Deny \(who)’s request"))
            }
            .controlSize(.small)
            .fixedSize()
            .opacity(isDenying ? 0 : 1)
            .accessibilityHidden(isDenying)
            .overlay {
                if isDenying {
                    DotSpinner(shape: .bits, size: 14, label: "Denying")
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// A grant that runs: somebody else's with "Revoke…", which asks first, the person's own with "End Now".
private struct AccessGrantRow: View {
    let environment: AppEnvironment
    let project: Project
    let grant: AccessRequest
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let end = AccessText.end(grant.endsAt, now: now)
        let reads = grant.readCount > 0 ? "read \(Plural.count(grant.readCount, "time"))" : nil
        HStack(spacing: 8) {
            AccessLabel(
                person: AccessText.person(of: grant),
                isOverride: grant.isOverride,
                line: AccessText.line(
                    keys: grant, rest: (["until \(end)"] + [reads].compactMap { $0 }).joined(separator: " · "),
                    warning: RelicTheme.warning(for: colorScheme)
                ),
                // Only an override's reason is shown: nobody else has read it.
                reason: grant.isOverride ? grant.reason : nil,
                help: AccessText.shortenedKeys(of: grant),
                spoken: spoken(end: end, reads: reads)
            )
            button
        }
    }

    private func spoken(end: String, reads: String?) -> String {
        var text = "\(AccessText.person(of: grant)) may read \(AccessText.spokenKeys(of: grant)) until \(end)"
        if let reads { text += ", \(reads)" }
        if grant.isOverride {
            text += ", override"
            if let reason = grant.reason { text += ". Reason: \(reason)" }
        }
        return text
    }

    /// Enabled without a plan too: both take access away.
    private var button: some View {
        let store = environment.projects
        let actions = environment.actions
        let isRunning = actions.busy == .revokingAccess(grant.id)
        let isMine = grant.isMine
        let who = AccessText.person(of: grant)
        return Button {
            guard !isRunning else { return }
            if isMine {
                actions.endAccess(grant, in: project.id)
            } else {
                actions.askToRevoke(grant, in: project)
            }
        } label: {
            BusyLabel(
                title: isMine ? "End Now" : "Revoke…", isBusy: isRunning, shape: .bits, size: 14,
                dotColor: .secondary, busyLabel: isMine ? "Ending" : "Revoking"
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRunning && store.isChanging)
        .accessibilityLabel(Text(verbatim: isMine ? "End your access now" : "Revoke \(who)’s access"))
    }
}
