import RelicDesktopCore
import SwiftUI

/// Creates a service account, then shows its token once, in the same sheet at the same size. The
/// token is a `SecretValue` in this view's state and nowhere else: no store, no router and no
/// notice ever has it. Closing the sheet drops it, and so does a lock.
struct NewServiceAccountSheet: View {
    static let size = CGSize(width: 480, height: 368)

    /// For an answer that never came. The token was in that answer, so an account that exists
    /// now is one that nobody can use.
    private static let unconfirmed = Notice(
        title: "Check whether it worked",
        message: "The Relic CLI didn’t confirm the service account. If the list has it, revoke it: its token was never shown."
    )

    private enum Expiry: Hashable, CaseIterable {
        case days30
        case days90
        case days180
        case year
        case never

        var title: String {
            switch self {
            case .days30: "In 30 days"
            case .days90: "In 90 days"
            case .days180: "In 180 days"
            case .year: "In 1 year"
            case .never: "Never"
            }
        }

        var days: Int? {
            switch self {
            case .days30: 30
            case .days90: 90
            case .days180: 180
            case .year: 365
            case .never: nil
            }
        }
    }

    private enum Origin: Hashable {
        case anywhere
        case gitHub
        case gitLab
    }

    let environment: AppEnvironment
    let project: Project

    @State private var name = ""
    @State private var expiry = Expiry.days90
    @State private var origin = Origin.anywhere
    @State private var repository = ""
    @State private var branch = ""
    @State private var failure: VaultError? = nil
    @State private var isRunning = false
    /// Set once the account exists. From then on the sheet shows its token and nothing else.
    @State private var created: CreatedServiceAccount? = nil
    @FocusState private var isNameFocused: Bool

    private var store: ProjectStore { environment.projects }

    var body: some View {
        // One container for both faces. A modifier on a bare `if` follows each face, and the form
        // that leaves would then count as the sheet that closes.
        ZStack {
            if let created {
                ServiceAccountToken(environment: environment, place: project.name.display, created: created)
            } else {
                form
            }
        }
        // The token leaves memory with the sheet, and with the session.
        .onDisappear { created = nil }
        .onChange(of: environment.store.lockCount) { created = nil }
    }

    // MARK: The form

    private var form: some View {
        let dots = GuardedDots(store.guarded, command: .lock, label: "Creating")
        return SheetScaffold(
            title: SheetTitle.plain("New Service Account"),
            place: project.name.display,
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: SheetAction(
                title: "Create",
                isEnabled: canCreate && !store.isChanging,
                isBusy: isRunning,
                busyShape: dots.shape,
                busyLabel: dots.label,
                perform: create
            ),
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            TextField("Name", text: $name, prompt: Text(verbatim: "github-deploy"))
                .focused($isNameFocused)
                .autocorrectionDisabled()
            Picker("Expires", selection: $expiry) {
                ForEach(Expiry.allCases, id: \.self) { choice in
                    Text(choice.title).tag(choice)
                }
            }
            Picker("Used from", selection: $origin) {
                Text("Anywhere").tag(Origin.anywhere)
                Text("GitHub Actions").tag(Origin.gitHub)
                Text("GitLab CI").tag(Origin.gitLab)
            }
            TextField(
                "Repository", text: $repository,
                prompt: Text(verbatim: origin == .gitLab ? "group/project" : "acme/shop-api")
            )
            .font(RelicTheme.monoDataFont)
            .autocorrectionDisabled()
            .disabled(origin == .anywhere)
            TextField("Branch", text: $branch, prompt: Text("All branches"))
                .autocorrectionDisabled()
                .disabled(origin == .anywhere)
        }
        // The answer of "Create" holds the token. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
        .onAppear { isNameFocused = true }
        .onChange(of: name) { failure = nil }
        .onChange(of: expiry) { failure = nil }
        .onChange(of: repository) { failure = nil }
        .onChange(of: branch) { failure = nil }
        .onChange(of: origin) { _, chosen in
            failure = nil
            // A disabled field with text in it would read as a part of the account.
            if chosen == .anywhere {
                repository = ""
                branch = ""
            }
        }
    }

    /// The rest is the store's to check, and the CLI's. What they refuse shows in the slot.
    private var canCreate: Bool {
        let hasName = name.contains { !$0.isWhitespace }
        return hasName && (origin == .anywhere || repository.contains { !$0.isWhitespace })
    }

    /// What the token is worth, said before it exists: alone, or only with a pipeline's own token.
    private var slot: SheetSlot {
        if let failure { return .error(Self.sentence(for: failure)) }
        if origin == .anywhere {
            return .note("The token alone is enough to read this project’s secrets. It is shown once, after you create it.")
        }
        return .note("The token works only in this repository’s pipelines, together with their OIDC token. It is shown once, after you create it.")
    }

    /// A request that didn't get through may still have reached Relic. The sheet stays for another
    /// try, and says what to look for first: an account whose token nobody has.
    private static func sentence(for failure: VaultError) -> String {
        guard case .network = failure else { return failure.brief }
        return "Couldn’t reach Relic. If the list has this account now, revoke it: its token was never shown."
    }

    private var draft: NewServiceAccount {
        let chosenBranch = branch.contains { !$0.isWhitespace } ? branch : nil
        let chosenOrigin: NewServiceAccount.Origin = switch origin {
        case .anywhere: .anywhere
        case .gitHub: .gitHub(repository: repository, branch: chosenBranch)
        case .gitLab: .gitLab(project: repository, branch: chosenBranch)
        }
        return NewServiceAccount(name: name, expiresInDays: expiry.days, origin: chosenOrigin)
    }

    /// The store checks the form, then asks for Touch ID or the login password, then runs.
    private func create() {
        guard canCreate, !isRunning, !store.isChanging else { return }
        let new = draft
        let store = store
        let projectID = project.id
        isRunning = true
        failure = nil
        Task {
            let result = await environment.actions.submit(ifUnknown: Self.unconfirmed) {
                try await store.createServiceAccount(new, in: projectID)
            }
            isRunning = false
            switch result {
            case .done(let account):
                created = account
            case .failed(.authenticationCancelled), .dropped:
                // The person knows what they did, or the sheet is closed.
                break
            case .failed(let error):
                failure = error
            }
        }
    }
}

/// The second face of the sheet: the new account's token. "Show" and "Copy" ask nothing here,
/// because creating the account asked, and the token exists only in this sheet. The sheet can
/// only be finished with "Done": no key closes it by accident.
private struct ServiceAccountToken: View {
    let environment: AppEnvironment
    /// The project's name, under the title.
    let place: String
    let created: CreatedServiceAccount

    /// When the token hides again. Nil while it is hidden.
    @State private var shownUntil: Date? = nil
    /// When the clipboard is cleared. The slot says "Copied" until then.
    @State private var copiedUntil: Date? = nil
    /// True once the token was shown or copied.
    @State private var wasTaken = false
    /// True after "Done" was pressed before that.
    @State private var warnsBeforeClosing = false

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Token for “\(created.name)”"),
            place: place,
            slot: slot,
            action: SheetAction(title: warnsBeforeClosing ? "Close Anyway" : "Done", perform: done),
            isRunning: false,
            hasCancel: false,
            onCancel: {}
        ) {
            tokenRow
            well
        }
        .interactiveDismissDisabled()
        .onAppear { Announcer.announce("Token created. It is shown once.") }
        .onChange(of: shownUntil != nil) { _, isShown in
            Announcer.announce(isShown ? "Token shown. It hides in 30 seconds." : "Token hidden")
        }
        .task(id: shownUntil) {
            guard await Self.reached(shownUntil) else { return }
            shownUntil = nil
        }
        .task(id: copiedUntil) {
            guard await Self.reached(copiedUntil) else { return }
            copiedUntil = nil
        }
    }

    // MARK: Rows

    /// The label, the countdown while the token is shown, and the two buttons, as in a secret's
    /// Value group.
    private var tokenRow: some View {
        LabeledContent {
            HStack(spacing: 6) {
                Button(action: toggle) {
                    Text(shownUntil == nil ? "Show" : "Hide")
                        .frame(minWidth: RelicTheme.smallButtonLabelWidth(46))
                }
                .accessibilityLabel(shownUntil == nil ? "Show Token" : "Hide Token")
                Button(action: copy) {
                    Text("Copy")
                        .frame(minWidth: RelicTheme.smallButtonLabelWidth(44))
                }
                .accessibilityLabel("Copy Token")
            }
            .controlSize(.small)
        } label: {
            HStack(spacing: 8) {
                Text("Token")
                if let shownUntil {
                    ValueCountdown(until: shownUntil)
                }
            }
        }
        .frame(minHeight: 22)
    }

    /// Four lines that hold bullets or the token. Its height is the same in both states.
    private var well: some View {
        wellContent
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .frame(height: SecretValueWell.height, alignment: .top)
    }

    @ViewBuilder
    private var wellContent: some View {
        if let shownUntil {
            // The hint counts down. The token's own view is not built again for it.
            let token = RevealedValueView(value: created.token, label: "Token")
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                token.accessibilityHint(Text(verbatim: ValueCountdown.text(until: shownUntil, now: timeline.date)))
            }
        } else {
            HiddenValueBullets()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Token")
                .accessibilityValue("hidden")
        }
    }

    // MARK: Slot

    private var slot: SheetSlot {
        if warnsBeforeClosing {
            return .warning("You haven’t copied the token. It can’t be shown again.")
        }
        if copiedUntil != nil {
            return .note("Copied. The clipboard is cleared in 30 seconds.")
        }
        return SheetSlot(style: .note, text: InlineCode.attributed(
            "This token can’t be shown again after you close this sheet. Store it in your CI provider’s secret storage as `RELIC_SERVICE_TOKEN`."
        ))
    }

    // MARK: Actions

    private func toggle() {
        environment.store.noteActivity()
        if shownUntil == nil {
            shownUntil = Date().addingTimeInterval(SecretRevealer.visibleDuration)
            take()
        } else {
            shownUntil = nil
        }
    }

    /// Marked on the clipboard as a secret's value is: for this Mac only, and cleared after 30
    /// seconds and by a lock.
    private func copy() {
        environment.projects.copyToken(created.token)
        copiedUntil = Date().addingTimeInterval(SecretRevealer.clipboardDuration)
        take()
    }

    private func take() {
        wasTaken = true
        warnsBeforeClosing = false
    }

    /// The first "Done" on a token that was neither shown nor copied only warns.
    private func done() {
        if wasTaken || warnsBeforeClosing {
            environment.router.closeSheet()
        } else {
            warnsBeforeClosing = true
        }
    }

    /// Waits until a moment. False when there is none, or when the wait was replaced by another.
    private static func reached(_ moment: Date?) async -> Bool {
        guard let moment else { return false }
        let seconds = moment.timeIntervalSinceNow
        if seconds > 0 { try? await Task.sleep(for: .seconds(seconds)) }
        return !Task.isCancelled
    }
}
