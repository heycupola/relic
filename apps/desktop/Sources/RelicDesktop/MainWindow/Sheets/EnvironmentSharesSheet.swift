import AppKit
import RelicDesktopCore
import SwiftUI

/// The environment shares of the account in both directions, and the person's own key. One sheet with
/// steps: the list, and one step for each command that has to be confirmed. Only its content changes.
/// A refresh hands out values, so it has the CLI's review and asks for Touch ID or the login password.
/// Revoking and leaving take access away, so their step is the only question.
struct EnvironmentSharesSheet: View {
    static let size = CGSize(width: 480, height: 460)

    private enum Step {
        case list
        case refresh(EnvironmentShare, ProjectStore.EnvironmentShareReview)
        case revoke(EnvironmentShare)
        case leave(EnvironmentShare)
    }

    let environment: AppEnvironment
    /// The address of the account, as it was when the sheet opened.
    let account: String?

    @State private var step = Step.list
    @State private var failure: VaultError? = nil
    /// How the last command ended, until the next one.
    @State private var result: String? = nil
    /// The share whose review is on its way.
    @State private var checking: EnvironmentShare.ID? = nil
    /// True while the command of a step runs.
    @State private var isRunning = false
    /// False until this sheet has asked for the list. What the store has before that is older.
    @State private var hasAsked = false

    private var store: ProjectStore { environment.projects }
    private var state: ProjectStore.LoadState { hasAsked ? store.environmentShares.state : .loading }
    private var isList: Bool {
        if case .list = step { true } else { false }
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain(title),
            place: place,
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: action,
            isRunning: isRunning,
            hasOwnSections: true,
            cancelTitle: "Back",
            hasCancel: !isList,
            onCancel: { showList() }
        ) {
            rows
        }
        // In a step the cancel key is "Back". It never closes the sheet over a question or an answer.
        .interactiveDismissDisabled(!isList)
        .background(KeyEventMonitor(handler: handleKey))
        .task { await load() }
        // As for the allowed emails: nothing shows the list after this, unless the sheet is open again.
        .onDisappear {
            if environment.router.sheet != .environmentShares { store.closeEnvironmentShares() }
        }
    }

    /// The list has one button, and that has the Return key. The cancel key closes the list too.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard isList, event.keyCode == Key.escape, Key.modifiers(event).isEmpty else { return false }
        environment.router.closeSheet()
        return true
    }

    // MARK: Header

    private var title: String {
        switch step {
        case .list: "Environment Shares"
        case .refresh: "Refresh Share"
        case .revoke: "Revoke this share?"
        case .leave: "Leave this share?"
        }
    }

    private var place: String? {
        switch step {
        case .list: account
        case .refresh(_, let review): "\(review.project) · \(review.environment)"
        case .revoke(let share), .leave(let share): "\(ShareText.project(share)) · \(ShareText.environment(share))"
        }
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        switch step {
        case .list:
            list
        case .refresh(_, let review):
            Section { ShareReviewRows(review: review) }
        case .revoke(let share):
            Section {
                ShareTextRow(label: "Shared with", text: share.otherParty ?? "An account without a verified email")
                ShareTextRow(label: "Secrets", text: share.keyCount.formatted())
            }
        case .leave(let share):
            Section {
                ShareTextRow(label: "From", text: share.otherParty ?? "An account without a verified email")
                ShareTextRow(label: "Secrets", text: share.keyCount.formatted())
            }
        }
    }

    @ViewBuilder
    private var list: some View {
        switch state {
        case .ready:
            let shares = store.environmentShares
            if let key = shares.ownKey {
                Section {
                    KeyFingerprintRow(fingerprint: key, label: "Your Key") { copyKey(key) }
                }
            }
            Section(Self.receivedTitle) {
                if shares.received.isEmpty { emptyRow("Nothing is shared with you") }
                ForEach(shares.received) { share in
                    row(share, detail: "from \(ShareText.person(share))", commands: [copyCommand(share), leave(share)])
                }
            }
            Section(Self.sentTitle) {
                if shares.sent.isEmpty { emptyRow("You share no environment") }
                ForEach(shares.sent) { share in
                    row(share, detail: "to \(ShareText.person(share))", commands: [refresh(share), revoke(share)])
                }
            }
            if shares.omitted > 0 {
                // Somebody who has a copy must not be missing without a word.
                Section {
                    Text("This app couldn’t read \(Plural.count(shares.omitted, "share")). The Relic CLI lists \(shares.omitted == 1 ? "it" : "them").")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                }
            }
        case .failed(.unsupportedCLI):
            Section { OutdatedCLIRow() }
        case .failed(let error):
            Section {
                FailureBox(title: "Environment shares didn’t load", message: error.brief, fillsRow: true) {
                    Task { await load() }
                }
            }
        case .idle, .loading:
            Section { SkeletonRow(upper: 264, lower: 264, label: "Loading environment shares") }
            Section(Self.receivedTitle) { SkeletonRow(upper: 148, lower: 212) }
            Section(Self.sentTitle) { SkeletonRow(upper: 176, lower: 196) }
        }
    }

    private static let receivedTitle = "Shared with You"
    private static let sentTitle = "Shared by You"

    private func emptyRow(_ text: String) -> some View {
        Text(text)
            .foregroundStyle(.secondary)
            .frame(minHeight: 34)
    }

    private func row(_ share: EnvironmentShare, detail: String, commands: [MenuEntry]) -> some View {
        EnvironmentShareRow(share: share, detail: detail, commands: commands, isChecking: checking == share.id)
    }

    // MARK: Commands of a row

    /// One question at a time: another row's command could replace the step that is about to open.
    private var isFree: Bool { checking == nil && !store.isChanging }

    private func refresh(_ share: EnvironmentShare) -> MenuEntry {
        MenuEntry(title: "Refresh…", isEnabled: isFree) { review(share) }
    }

    private func revoke(_ share: EnvironmentShare) -> MenuEntry {
        MenuEntry(title: "Revoke…", isEnabled: isFree) { show(.revoke(share)) }
    }

    private func leave(_ share: EnvironmentShare) -> MenuEntry {
        MenuEntry(title: "Leave…", isEnabled: isFree) { show(.leave(share)) }
    }

    /// The CLI has no command that prints a received share, so its values are for a command in Terminal.
    private func copyCommand(_ share: EnvironmentShare) -> MenuEntry {
        let command = TerminalCommand.useShare(share.id)
        return MenuEntry(title: "Copy Command", isAllowed: command != nil) {
            guard let command else { return }
            Pasteboard.copyText(command)
            say("Copied. In Terminal, add your command after the two dashes.")
        }
    }

    private func copyKey(_ key: String) {
        Pasteboard.copyText(KeyFingerprint.text(key))
        say("Copied your key.")
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if let failure { return .error(failure.brief) }
        switch step {
        case .list:
            if let result { return .note(result) }
            // Nothing is said before the list is here: the sentence depends on it.
            guard state == .ready else { return nil }
            // The CLI doesn't say which share is out of date, so the sheet says that one can be.
            if !store.environmentShares.sent.isEmpty {
                return .note("A share stops working when its environment changes, until you refresh it.")
            }
            return .note("To share an environment, choose Share… in its menu.")
        case .refresh:
            return .note("They get the values as they are now. Check their key again: it has to be the one that their Relic shows.")
        case .revoke:
            return .warning("They lose this copy now. What they already used stays with them, so rotate what matters.")
        case .leave:
            return .warning("You lose this copy. Only its owner can share it with you again.")
        }
    }

    private func say(_ sentence: String) {
        failure = nil
        result = sentence
    }

    // MARK: The button

    private var action: SheetAction {
        switch step {
        case .list:
            return SheetAction(title: "Done") { environment.router.closeSheet() }
        case .refresh(let share, let review):
            let dots = GuardedDots(store.guarded, command: .lock, label: "Refreshing")
            return SheetAction(
                title: "Refresh", isEnabled: !store.isChanging, isBusy: isRunning, busyShape: dots.shape, busyLabel: dots.label
            ) {
                let store = store
                run(on: share, saying: "\(review.email) has the current values of \(review.environment).") {
                    try await store.refreshShare(review)
                }
            }
        case .revoke(let share):
            return end(share, title: "Revoke", busyLabel: "Revoking",
                       saying: share.otherParty.map { "The share with \($0) ended." } ?? "The share ended.")
        case .leave(let share):
            return end(share, title: "Leave", busyLabel: "Leaving",
                       saying: share.environment.map { "You left \($0)." } ?? "You left the share.")
        }
    }

    /// The owner and the recipient end a share with the same command.
    private func end(_ share: EnvironmentShare, title: String, busyLabel: String, saying sentence: String) -> SheetAction {
        SheetAction(title: title, isEnabled: !store.isChanging, isBusy: isRunning, busyLabel: busyLabel) {
            let store = store
            run(on: share, saying: sentence) { try await store.revokeShare(share.id) }
        }
    }

    // MARK: Actions

    private func load() async {
        hasAsked = true
        await store.loadEnvironmentShares()
    }

    private func show(_ step: Step) {
        failure = nil
        result = nil
        self.step = step
    }

    private func showList(saying failure: VaultError? = nil) {
        show(.list)
        self.failure = failure
    }

    /// Reads what a refresh would hand over now. Nothing is sent and nothing is asked.
    private func review(_ share: EnvironmentShare) {
        guard isFree else { return }
        let store = store
        failure = nil
        result = nil
        checking = share.id
        Task {
            let found = await environment.actions.look { try await store.reviewRefresh(of: share.id) }
            checking = nil
            switch found {
            case .success(let review)?: show(.refresh(share, review))
            case .failure(let error)?: failure = error
            case nil: break
            }
        }
    }

    /// What the step says doesn't hold any more after these, and the list has been loaded again.
    private static func endsStep(_ error: VaultError) -> Bool {
        switch error {
        case .notFound, .reviewChanged, .outcomeUnknown: true
        default: false
        }
    }

    /// Runs the command of a step. The list is loaded again before it has answered, so the step gives its
    /// place to a list that shows the result.
    private func run(on share: EnvironmentShare, saying sentence: String,
                     _ change: @escaping @MainActor () async throws -> Void) {
        guard !isRunning, !store.isChanging else { return }
        isRunning = true
        failure = nil
        Task {
            let ended = await environment.actions.run(.changingShare(share.id), change)
            isRunning = false
            switch ended {
            case .success?:
                show(.list)
                result = sentence
            case .failure(.authenticationCancelled)?:
                // The person knows what they did.
                break
            case .failure(let error)?:
                if Self.endsStep(error) { showList(saying: error) } else { failure = error }
            case nil:
                // The app locked, and the sheet is closed.
                break
            }
        }
    }
}

/// The names of a share. The CLI gives none for what is deleted.
private enum ShareText {
    static func environment(_ share: EnvironmentShare) -> String { share.environment ?? "Deleted environment" }
    static func project(_ share: EnvironmentShare) -> String { share.project ?? "Deleted project" }
    static func person(_ share: EnvironmentShare) -> String { share.otherParty ?? "an account without a verified email" }
}

private struct EnvironmentShareRow: View {
    let share: EnvironmentShare
    /// "from alice@example.com" or "to alice@example.com".
    let detail: String
    let commands: [MenuEntry]
    /// True while the review of its refresh loads. The dots stand in the menu's place.
    let isChecking: Bool

    var body: some View {
        let name = "\(ShareText.environment(share)) · \(ShareText.project(share))"
        let meta = "\(detail) · \(Plural.count(share.keyCount, "secret")) · \(VaultFormat.day(share.updatedAt))"
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: name)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(Color.primary)
                Text(verbatim: meta)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .truncationMode(.middle)
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .help("\(name)\n\(meta)")
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(name), \(meta)"))
            more(name)
        }
    }

    private func more(_ name: String) -> some View {
        Menu {
            MenuEntries([commands])
        } label: {
            Label("More", systemImage: "ellipsis.circle")
        }
        .labelStyle(.iconOnly)
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("More")
        .accessibilityLabel(Text(verbatim: "More for \(name)"))
        .opacity(isChecking ? 0 : 1)
        .disabled(isChecking)
        .accessibilityHidden(isChecking)
        .overlay {
            if isChecking {
                DotSpinner(shape: .bits, size: 14, label: "Checking \(name)")
                    .foregroundStyle(.secondary)
            }
        }
    }
}
