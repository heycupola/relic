import RelicDesktopCore
import SwiftUI

/// Gives a person the project key, in two steps, so that what is approved is what was seen. The
/// form finds the account. The second step shows who gets the key, as what, and the fingerprint of
/// the key that it is encrypted for. "Add" sends that same review, and the store asks for Touch ID
/// or the login password before it runs. Any edit goes through "Back" and a new review.
struct AddCollaboratorSheet: View {
    /// One size for both steps. The second step's rows stand where the form's did, and the ones it
    /// adds arrive in space that was there from the start: "Key" is two lines high, and an
    /// organization's project also has "Role" and "Every member".
    static func size(of project: Project) -> CGSize {
        CGSize(width: 480, height: project.organization == nil ? 280 : 352)
    }

    let environment: AppEnvironment
    let project: Project
    /// What the plan includes for this project, as the page had it when the sheet opened.
    let seats: PlanLimits.Count?
    /// The collaborators' addresses at that time, in lowercase.
    let known: Set<String>

    @State private var email = ""
    @State private var role = CollaboratorRole.viewer
    /// What the CLI found for the form. The second step shows while it is set.
    @State private var review: ProjectStore.CollaboratorReview? = nil
    @State private var failure: VaultError? = nil
    /// What the CLI said this person costs. It belongs to the review.
    @State private var price: String? = nil
    @State private var isChecking = false
    @State private var isAdding = false
    @FocusState private var isEmailFocused: Bool

    private var store: ProjectStore { environment.projects }
    /// Only an organization's project has roles: the CLI takes one for nothing else.
    private var hasRoles: Bool { project.organization != nil }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Add Collaborator"),
            place: project.name.display,
            slot: slot,
            leading: leading,
            action: review == nil ? continueAction : addAction,
            isRunning: isChecking || isAdding,
            cancelTitle: review == nil ? "Cancel" : "Back",
            onCancel: cancel
        ) {
            if let review {
                reviewRows(review)
            } else {
                formRows
            }
        }
        .onAppear { isEmailFocused = true }
        .onChange(of: email) { failure = nil }
        .onChange(of: role) { failure = nil }
    }

    // MARK: The form

    @ViewBuilder
    private var formRows: some View {
        TextField("Email", text: $email, prompt: Text(verbatim: "name@example.com"))
            .focused($isEmailFocused)
            .autocorrectionDisabled()
        if hasRoles {
            Picker("Role", selection: $role) {
                Text(Self.title(of: .viewer)).tag(CollaboratorRole.viewer)
                Text(Self.title(of: .editor)).tag(CollaboratorRole.editor)
            }
        }
    }

    private var typedEmail: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// All that the app checks itself. Whether the address has an account is the CLI's to say.
    private var isEmailPlausible: Bool {
        let typed = typedEmail
        let parts = typed.split(separator: "@", omittingEmptySubsequences: false)
        return parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".") && typed.count <= 254
            && !typed.contains(where: \.isWhitespace)
    }

    /// The two refusals that the app can know before it asks, said while the address is typed.
    private var knownProblem: String? {
        let typed = typedEmail.lowercased()
        guard !typed.isEmpty else { return nil }
        if let own = store.account?.email, own.lowercased() == typed { return "That is your own account." }
        if known.contains(typed) { return "\(typedEmail) is already a collaborator." }
        return nil
    }

    private var continueAction: SheetAction {
        SheetAction(
            title: "Continue",
            isEnabled: isEmailPlausible && knownProblem == nil,
            isBusy: isChecking,
            busyShape: .bits,
            busyLabel: "Checking",
            perform: check
        )
    }

    // MARK: The second step

    /// The address is the one that found the account, which can differ in capitals from what was typed.
    @ViewBuilder
    private func reviewRows(_ review: ProjectStore.CollaboratorReview) -> some View {
        LabeledContent("Email") {
            Text(verbatim: review.email)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(review.email)
        }
        if let role = review.role {
            LabeledContent("Role") {
                Text(Self.title(of: role))
            }
        }
        if let access = review.organizationAccess, access != .none {
            // The person gets at least this, whatever "Role" says.
            LabeledContent("Every member") {
                Text(access == .editor ? "Can edit" : "Can view")
            }
            .help("What every member of the organization can do in this project, whatever their role here.")
        }
        if let fingerprint = review.keyFingerprint {
            KeyFingerprintRow(fingerprint: fingerprint)
        }
    }

    private var addAction: SheetAction {
        let dots = GuardedDots(store.guarded, command: .lock, label: "Adding")
        return SheetAction(
            title: price == nil ? "Add" : "Confirm",
            isEnabled: !store.isChanging,
            isBusy: isAdding,
            busyShape: dots.shape,
            busyLabel: dots.label,
            perform: add
        )
    }

    private static func title(of role: CollaboratorRole) -> String {
        switch role {
        case .viewer: "Can view"
        case .editor: "Can edit"
        case .admin: "Admin"
        }
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if let review {
            if let failure { return .error(failure.brief) }
            if let price { return .price(price) }
            return SheetSlot(style: .note, text: reviewNote(review))
        }
        // What was typed is shown as it is, and never read as anything else.
        if let knownProblem { return SheetSlot(style: .error, text: AttributedString(knownProblem)) }
        if let failure { return .error(ErrorText.repeatable(failure)) }
        return .note(formNote)
    }

    /// What is encrypted and where, said once. For a personal project the plan's numbers follow.
    /// The project's name stands under the title, and is not in here: the note has three lines
    /// for names of any length.
    private var formNote: String {
        let key = "The project key is encrypted for them on this Mac."
        guard !hasRoles else { return "\(key)\nEditors can change secrets. Viewers can read them." }
        let reads = "They can read this project’s secrets."
        guard let seats else { return "\(key)\n\(reads)" }
        if seats.limit == 0 { return "Relic Pro is needed to add collaborators." }
        if seats.used < seats.limit {
            let plan = store.account?.plan ?? "Your plan"
            let included = Plural.count(seats.limit, "collaborator")
            return "\(key)\n\(reads) \(plan) includes \(included) per project. This one has \(seats.used.formatted())."
        }
        let used = seats.limit == 1
            ? "The 1 included collaborator is used."
            : "The \(seats.limit.formatted()) included collaborators are used."
        return "\(key)\n\(reads) \(used) Nothing is charged before you confirm."
    }

    /// The fingerprint is there to be compared. A CLI without a review encrypts for the key that
    /// Relic's server names, and the sheet says that this check is missing.
    private func reviewNote(_ review: ProjectStore.CollaboratorReview) -> AttributedString {
        guard review.keyFingerprint != nil else {
            return AttributedString(
                "This Relic CLI can’t show the fingerprint of their key. Update it to compare keys before you add somebody."
            )
        }
        return InlineCode.attributed(
            "Ask them what `relic env shares` shows as “Your key”. Add them only if it is this key."
        )
    }

    /// "Open Dashboard", for a refusal that names a plan and for a plan without collaborators.
    private var leading: SheetAction? {
        if let link = SheetAction.openDashboard(for: failure) { return link }
        guard review == nil, failure == nil, knownProblem == nil, !hasRoles, seats?.limit == 0 else { return nil }
        return SheetAction(title: "Open Dashboard") {
            environment.openDashboard()
        }
    }

    // MARK: Actions

    /// "Back" in the second step, and the cancel key there. The review and its price go.
    private func cancel() {
        guard review != nil else {
            environment.router.closeSheet()
            return
        }
        showForm()
    }

    private func showForm(saying failure: VaultError? = nil) {
        review = nil
        price = nil
        self.failure = failure
        // The field is back in the next turn.
        Task { isEmailFocused = true }
    }

    /// "Continue": finds the account and its key. Nobody is added and nothing is asked.
    private func check() {
        let typed = typedEmail
        guard review == nil, isEmailPlausible, knownProblem == nil, !isChecking else { return }
        let sentRole = hasRoles ? role : nil
        let store = store
        let projectID = project.id
        isChecking = true
        failure = nil
        Task {
            let result = await environment.actions.look {
                try await store.reviewCollaborator(typed, role: sentRole, in: projectID)
            }
            isChecking = false
            switch result {
            case .success(let found)?:
                price = nil
                review = found
            case .failure(let error)?:
                failure = error
                isEmailFocused = true
            case nil:
                break
            }
        }
    }

    /// "Add", and "Confirm" for a price. Both ask for Touch ID or the login password in the store.
    private func add() {
        guard let review, !isAdding, !store.isChanging else { return }
        let confirmedPrice = price
        let store = store
        isAdding = true
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await store.addCollaborator(review, confirmedPrice: confirmedPrice)
            }
            switch result {
            case .done:
                // The dots stay while the sheet closes. The new row is the result.
                environment.router.closeSheet()
                Announcer.announce("Added \(review.email)")
            case .failed(.paymentConfirmationNeeded(let asked)):
                isAdding = false
                price = asked
            case .failed(.authenticationCancelled):
                // The person knows what they did. A price stays to be confirmed.
                isAdding = false
            case .failed(.reviewChanged):
                isAdding = false
                showForm(saying: .reviewChanged)
            case .failed(.invalidInput(let sentence)):
                // About the address or the role, which only the form can change. A CLI without a
                // review says "User not found" here and not at "Continue".
                isAdding = false
                showForm(saying: .invalidInput(sentence))
            case .failed(let error):
                isAdding = false
                if !Self.leavesPrice(error) { price = nil }
                failure = error
            case .dropped:
                isAdding = false
            }
        }
    }

    /// The store keeps a price confirmable until the command has run. These three end before that.
    private static func leavesPrice(_ error: VaultError) -> Bool {
        switch error {
        case .authenticationFailed, .authenticationUnavailable, .busy: true
        default: false
        }
    }
}
