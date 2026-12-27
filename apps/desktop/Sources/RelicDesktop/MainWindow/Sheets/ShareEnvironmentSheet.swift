import RelicDesktopCore
import SwiftUI

/// Hands a read-only copy of an environment's values to one other account, in the two steps of
/// `AddCollaboratorSheet`: the form finds the account, and the second step shows who gets how much, and
/// the fingerprint of the key that it is encrypted for. "Share" sends that same review, and the store
/// asks for Touch ID or the login password before it runs.
struct ShareEnvironmentSheet: View {
    /// One size for both steps. The second one has two rows more than the form.
    static let size = CGSize(width: 480, height: 316)

    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment

    @State private var email = ""
    /// What the CLI found for the form. The second step shows while it is set.
    @State private var review: ProjectStore.EnvironmentShareReview? = nil
    @State private var failure: VaultError? = nil
    @State private var isChecking = false
    @State private var isSharing = false
    @FocusState private var isEmailFocused: Bool

    private var store: ProjectStore { environment.projects }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Share \(listed.name.display)"),
            place: project.name.display,
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: review == nil ? continueAction : shareAction,
            isRunning: isChecking || isSharing,
            cancelTitle: review == nil ? "Cancel" : "Back",
            onCancel: cancel
        ) {
            if let review {
                ShareReviewRows(review: review)
            } else {
                TextField("Email", text: $email, prompt: Text(verbatim: "name@example.com"))
                    .focused($isEmailFocused)
                    .autocorrectionDisabled()
            }
        }
        .onAppear { isEmailFocused = true }
        .onChange(of: email) { failure = nil }
    }

    // MARK: The buttons

    private var typedEmail: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The one refusal that the app can know before it asks.
    private var isOwnEmail: Bool {
        store.account?.email.lowercased() == typedEmail.lowercased()
    }

    private var canContinue: Bool {
        TypedEmail.isPlausible(typedEmail) && !isOwnEmail
    }

    private var continueAction: SheetAction {
        SheetAction(
            title: "Continue", isEnabled: canContinue, isBusy: isChecking, busyShape: .bits, busyLabel: "Checking",
            perform: check
        )
    }

    private var shareAction: SheetAction {
        let dots = GuardedDots(store.guarded, command: .lock, label: "Sharing")
        return SheetAction(
            title: "Share", isEnabled: !store.isChanging, isBusy: isSharing, busyShape: dots.shape, busyLabel: dots.label,
            perform: share
        )
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if review != nil {
            if let failure { return .error(failure.brief) }
            return SheetSlot(style: .note, text: InlineCode.attributed(
                "Ask them for their key: Environment Shares… in their account menu, or `relic env shares`. Share only if it is this key."
            ))
        }
        if isOwnEmail { return .error("That is your own account.") }
        if let failure { return .error(ErrorText.repeatable(failure)) }
        return .note("They get a read-only copy of the values, encrypted for them on this Mac. Someone outside your projects first has to allow your email.")
    }

    // MARK: Actions

    /// "Back" in the second step, and the cancel key there. The review goes.
    private func cancel() {
        guard review != nil else {
            environment.router.closeSheet()
            return
        }
        showForm()
    }

    private func showForm(saying failure: VaultError? = nil) {
        review = nil
        self.failure = failure
        // The field is back in the next turn.
        Task { isEmailFocused = true }
    }

    /// "Continue": finds the account and its key. Nothing is shared and nothing is asked.
    private func check() {
        let typed = typedEmail
        guard review == nil, canContinue, !isChecking else { return }
        let store = store, id = listed.id
        isChecking = true
        failure = nil
        Task {
            let result = await environment.actions.look {
                try await store.reviewEnvironmentShare(of: id, with: typed)
            }
            isChecking = false
            switch result {
            case .success(let found)?:
                review = found
            case .failure(let error)?:
                failure = error
                // The field was disabled while the command ran, which takes the keyboard from it.
                Task { isEmailFocused = true }
            case nil:
                break
            }
        }
    }

    private func share() {
        guard let review, !isSharing, !store.isChanging else { return }
        let store = store
        isSharing = true
        failure = nil
        Task {
            let result = await environment.actions.submit(ifUnknown: .shareUnknown) {
                try await store.shareEnvironment(review)
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes. No page lists the share, so the toast says it.
                environment.router.closeSheet()
                environment.feedback.showToast("Shared \(review.environment) with \(review.email)")
            case .failed(.authenticationCancelled):
                // The person knows what they did.
                isSharing = false
            case .failed(.reviewChanged):
                isSharing = false
                showForm(saying: .reviewChanged)
            case .failed(.invalidInput(let sentence)):
                // About the address, which only the form can change.
                isSharing = false
                showForm(saying: .invalidInput(sentence))
            case .failed(let error):
                isSharing = false
                failure = error
            case .dropped:
                isSharing = false
            }
        }
    }
}
