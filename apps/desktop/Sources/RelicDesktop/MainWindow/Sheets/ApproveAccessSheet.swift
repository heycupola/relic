import RelicDesktopCore
import SwiftUI

/// Approves one request to read values. The rows are what the Relic CLI says the approval would
/// give, not what the list said: the CLI checks the request again and names the key that gets the
/// values. "Approve" asks for Touch ID or the login password, and approves exactly that.
///
/// A CLI that approves only in Terminal gets the command to copy in the place of the button.
struct ApproveAccessSheet: View {
    static let size = CGSize(width: 480, height: 396)

    let environment: AppEnvironment
    let project: Project
    /// The row that was clicked. Its environment names the sheet before the CLI has answered.
    let listed: AccessRequest

    private enum Phase: Equatable {
        case loading
        case reviewed
        /// The CLI can't approve from here. The sheet shows what the list said and the command.
        case terminal
        case failed(VaultError)
    }

    @State private var phase = Phase.loading
    @State private var review: ProjectStore.AccessApproval?
    /// The time that the review on screen was asked with. Nil keeps the time that was asked for.
    @State private var chosen: AccessDuration?
    /// What the pop-up shows while a review for another time is on its way.
    @State private var wanted: AccessDuration?
    /// The time that the request asked for, from the first review.
    @State private var requested: TimeInterval?
    @State private var isChecking = false
    @State private var isApproving = false
    @State private var failure: VaultError?
    @State private var note: String?
    @State private var hasCopied = false

    private var store: ProjectStore { environment.projects }
    private var isRunning: Bool { isApproving }

    var body: some View {
        SheetScaffold(
            // What the CLI checked wins over the row that was clicked: the approval is for its names.
            title: SheetTitle.plain("Approve Access to \(review?.environment ?? listed.environment)"),
            place: review?.project ?? project.name.display,
            slot: slot,
            leading: leading,
            action: action,
            isRunning: isRunning,
            cancelTitle: phase == .terminal ? "Done" : "Cancel",
            onCancel: close
        ) {
            rows
        }
        // The answer of "Approve" is somebody's access. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
        .task { await load(for: nil) }
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        switch phase {
        case .loading, .failed:
            // One skeleton in the shape of the rows, also while a failure says why they aren't there.
            SkeletonRow(upper: 132, lower: 176, label: phase == .loading ? "Loading the request" : nil)
            SkeletonRow(upper: 104, lower: 152)
            SkeletonRow(upper: 148, lower: 168)
        case .reviewed:
            if let review {
                reviewedRows(review)
            }
        case .terminal:
            listedRows
            if let command = TerminalCommand.approveAccess(listed.id) {
                CommandRow(command: command)
            }
        }
    }

    @ViewBuilder
    private func reviewedRows(_ review: ProjectStore.AccessApproval) -> some View {
        fromRow(name: review.requesterName, email: review.requesterEmail)
        valueRow(
            "Keys", AccessText.keys(review.keys, all: review.allKeys, folder: review.folder),
            whole: AccessText.everyKey(review.keys, all: review.allKeys, folder: review.folder), isKeys: !review.allKeys
        )
        Picker("For", selection: duration) {
            if let requested, AccessDuration.allCases.allSatisfy({ $0.seconds != requested }) {
                // A time that the pop-up doesn't have stays what it is until another is chosen.
                Text(verbatim: AccessText.duration(requested)).tag(AccessDuration?.none)
            }
            ForEach(AccessDuration.allCases, id: \.self) { duration in
                Text(verbatim: duration.title).tag(AccessDuration?.some(duration))
            }
        }
        .disabled(isChecking)
        reasonRow(review.reason)
        if !review.isFromMember {
            // Somebody outside of the project gets the values encrypted for this key.
            KeyFingerprintRow(fingerprint: review.keyFingerprint)
        }
    }

    /// What the list said, for a CLI that has no review. Nothing here can be approved from the app.
    @ViewBuilder
    private var listedRows: some View {
        if let email = listed.requester?.email {
            fromRow(name: listed.requester?.name, email: email)
        } else {
            valueRow("From", AccessText.person(of: listed))
        }
        valueRow("Keys", AccessText.keys(of: listed), whole: AccessText.everyKey(of: listed), isKeys: !listed.allKeys)
        valueRow("For", AccessText.duration(listed.requestedDuration))
        reasonRow(listed.reason)
    }

    private func fromRow(name: String?, email: String) -> some View {
        LabeledContent("From") {
            VStack(alignment: .trailing, spacing: 2) {
                if let name {
                    Text(verbatim: name)
                        .foregroundStyle(Color.primary)
                }
                Text(verbatim: email)
                    .font(name == nil ? RelicTheme.bodyFont : RelicTheme.metaFont)
                    .foregroundStyle(name == nil ? Color.primary : Color.secondary)
            }
            .lineLimit(1)
            .truncationMode(.middle)
            .frame(minHeight: 32)
            .help(email)
        }
    }

    /// `whole` is the value when the row shortens it: the pointer and VoiceOver get all of it.
    private func valueRow(_ label: String, _ value: String, whole: String? = nil, isKeys: Bool = false) -> some View {
        LabeledContent(label) {
            Text(verbatim: value)
                .font(isKeys ? RelicTheme.monoDataFont : RelicTheme.bodyFont)
                .foregroundStyle(Color.primary)
                .lineLimit(2)
                .truncationMode(.middle)
                .multilineTextAlignment(.trailing)
                .help(whole ?? value)
                .accessibilityLabel(Text(verbatim: whole ?? value))
        }
    }

    /// Two lines high whatever it holds, so the rows under it stay where they are.
    private func reasonRow(_ reason: String?) -> some View {
        LabeledContent("Reason") {
            Text(verbatim: reason ?? "None")
                .foregroundStyle(reason == nil ? Color.secondary : Color.primary)
                .lineLimit(2)
                .multilineTextAlignment(.trailing)
                .frame(minHeight: 32, alignment: .topTrailing)
                .modifier(OptionalHelp(text: reason))
        }
    }

    /// The pop-up shows the time that is asked of the CLI. A choice loads the review again, because
    /// the approval has to be for the time that the person saw.
    private var duration: Binding<AccessDuration?> {
        Binding(
            get: { (isChecking ? wanted : chosen) ?? requestedCase },
            set: { new in
                guard new != (chosen ?? requestedCase), !isChecking, !isApproving else { return }
                // What was said about the review before is not about the one that is asked for now.
                note = nil
                Task { await load(for: new) }
            }
        )
    }

    /// The pop-up's own case for the time that was asked for, when it has one.
    private var requestedCase: AccessDuration? {
        guard let requested else { return nil }
        return AccessDuration.allCases.first { $0.seconds == requested }
    }

    // MARK: Slot and buttons

    private var slot: SheetSlot? {
        switch phase {
        case .loading:
            return nil
        case .failed(let error):
            return .error("The request didn’t load. \(error.brief)")
        case .terminal:
            if hasCopied { return .note("Copied. Paste it in Terminal.") }
            if TerminalCommand.approveAccess(listed.id) == nil {
                return SheetSlot(style: .note, text: InlineCode.attributed("Run `relic access list` in Terminal and approve it there."))
            }
            return .note("This Relic CLI approves only in Terminal. Run the command there and type the requester’s email when it asks.")
        case .reviewed:
            if let failure { return .error(failure.brief) }
            if let note { return .warning(note) }
            return .note("They can read these values until the time ends. Each read is written to the audit log.")
        }
    }

    private var leading: SheetAction? {
        guard case .failed = phase else { return nil }
        return SheetAction(title: "Try Again") {
            Task { await load(for: nil) }
        }
    }

    private var action: SheetAction {
        if phase == .terminal {
            let command = TerminalCommand.approveAccess(listed.id)
            return SheetAction(title: "Copy Command", isEnabled: command != nil) {
                guard let command else { return }
                Pasteboard.copyText(command)
                hasCopied = true
                Announcer.announce("Copied command")
            }
        }
        // The store asks for Touch ID or the login password before it runs the command.
        let dots = GuardedDots(store.guarded, command: .lock, label: "Approving")
        return SheetAction(
            title: "Approve",
            isEnabled: phase == .reviewed && review != nil && !isChecking && !store.isChanging,
            isBusy: isApproving, busyShape: dots.shape, busyLabel: dots.label, perform: approve
        )
    }

    // MARK: Actions

    /// Asks the CLI what approving would give. Nothing is approved and nothing is asked of the person.
    private func load(for duration: AccessDuration?) async {
        guard !isChecking, !isApproving else { return }
        let store = store, id = listed.id, projectID = project.id
        isChecking = true
        wanted = duration
        failure = nil
        // "Try Again" starts over: the skeleton says that the request is on its way.
        if review == nil { phase = .loading }
        let result = await environment.actions.look { try await store.reviewAccess(id, in: projectID, for: duration) }
        isChecking = false
        // "Cancel" works while the CLI is asked. What comes back then is about a sheet that is gone.
        guard environment.router.sheet == .approveAccess(id, in: projectID) else { return }
        switch result {
        case .success(let review)?:
            if requested == nil { requested = review.duration }
            self.review = review
            chosen = duration
            phase = .reviewed
        case .failure(.unsupportedCLI)?:
            phase = .terminal
        case .failure(let error)?:
            if closes(error) { return }
            if review == nil {
                phase = .failed(error)
            } else {
                // The review on screen is still the one for the time before. The pop-up goes back to it.
                failure = error
            }
        case nil:
            // The app locked, and the sheet is closed.
            break
        }
    }

    private func approve() {
        guard let review, phase == .reviewed, !isChecking, !isApproving, !store.isChanging else { return }
        let store = store
        let email = review.requesterEmail
        isApproving = true
        failure = nil
        note = nil
        Task {
            switch await environment.actions.submit({ try await store.approveAccess(review) }) {
            case .done:
                // The dots stay while the sheet closes. The new grant's row is the result.
                environment.router.closeSheet()
                environment.feedback.showToast("Approved \(email)’s access")
            case .failed(.authenticationCancelled):
                // The person knows what they did.
                isApproving = false
            case .failed(.reviewChanged):
                isApproving = false
                await load(for: chosen)
                if phase == .reviewed { note = "The request changed. Look at it again." }
            case .failed(let error):
                isApproving = false
                if !closes(error) { failure = error }
            case .dropped:
                isApproving = false
            }
        }
    }

    /// A request that is no longer open, and a CLI that is signed in as somebody else: the sheet
    /// has nothing left to approve. The store has loaded the list again, and the notice says why.
    private func closes(_ error: VaultError) -> Bool {
        switch error {
        case .notFound(.request, _), .reviewChanged:
            environment.router.closeSheet()
            environment.feedback.show(Notice(title: error.title, message: error.message))
            return true
        default:
            return false
        }
    }

    /// "Done" of the Terminal form: the person may have approved it there meanwhile.
    private func close() {
        environment.router.closeSheet()
        guard phase == .terminal else { return }
        let store = store, projectID = project.id
        Task { await store.reloadAccess(ofProject: projectID) }
    }
}

/// A command for Terminal, as text to select or copy. It holds fixed words and IDs only.
struct CommandRow: View {
    let command: String

    var body: some View {
        Text(verbatim: command)
            .font(RelicTheme.monoDataFont)
            .lineLimit(1)
            .truncationMode(.middle)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(command)
            .accessibilityLabel("Command for Terminal")
            .accessibilityValue(Text(verbatim: command))
    }
}
