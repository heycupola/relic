import RelicDesktopCore
import SwiftUI

/// Who may find this account by email. "Allow" and "Remove" act at once and ask nothing: neither
/// hands out a key or a value. The list stays open for the next one, and the slot says how each ended:
/// the rows don't show it when the email was already allowed or when the list didn't load after it.
struct AllowedEmailsSheet: View {
    static let size = CGSize(width: 480, height: 396)

    let environment: AppEnvironment
    /// The address that the others have to use, as it was when the sheet opened.
    let account: String?

    @State private var email = ""
    @State private var failure: VaultError? = nil
    /// How the last "Allow" or "Remove" ended, until the next one or until something is typed.
    @State private var result: SheetSlot? = nil
    /// False until this sheet has asked for the list. What the store has before that is older.
    @State private var hasAsked = false
    @FocusState private var isEmailFocused: Bool

    private var store: ProjectStore { environment.projects }
    private var state: ProjectStore.LoadState { hasAsked ? store.allowedEmails.state : .loading }
    /// Nobody can be allowed with this CLI.
    private var isOutdated: Bool { state == .failed(.unsupportedCLI) }
    private var isAllowing: Bool { environment.actions.busy == .allowingEmail }
    private var isRemoving: Bool {
        if case .disallowingEmail? = environment.actions.busy { true } else { false }
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Allowed Emails"),
            place: account,
            accessory: AnyView(emailField),
            slot: slot,
            action: SheetAction(
                title: "Allow",
                isEnabled: canAllow,
                isBusy: isAllowing,
                busyLabel: "Allowing",
                perform: allow
            ),
            isRunning: isAllowing || isRemoving,
            disablesRows: false,
            cancelTitle: "Done",
            onCancel: { environment.router.closeSheet() }
        ) {
            rows
        }
        // A failure is said in the slot, so no key may close the sheet before the answer.
        .interactiveDismissDisabled(isAllowing || isRemoving)
        .onAppear { isEmailFocused = true }
        .onChange(of: email) { _, typed in
            // "Allow" empties the field, and says nothing by that.
            if !typed.isEmpty { clearSlot() }
        }
        .task { await load() }
        // Nothing shows the list after this, unless the sheet was opened again before this one was gone:
        // the list is then the new one's.
        .onDisappear {
            if environment.router.sheet != .allowedEmails { store.closeAllowedEmails() }
        }
    }

    /// Over the list and not in it: "Allow" must not act on a field that has scrolled away.
    private var emailField: some View {
        TextField("Email", text: $email, prompt: Text(verbatim: "name@example.com"))
            .textFieldStyle(.roundedBorder)
            .labelsHidden()
            .focused($isEmailFocused)
            .autocorrectionDisabled()
            .disabled(store.isChanging || isOutdated)
            .accessibilityLabel("Email")
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        switch state {
        case .ready:
            let list = store.allowedEmails
            if list.emails.isEmpty {
                Text("Nobody yet")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(list.emails) { allowed in
                    AllowedEmailRow(environment: environment, allowed: allowed) { remove(allowed) }
                }
            }
            if list.omitted > 0 {
                // Somebody who may find the account must not be missing without a word.
                Text("This app couldn’t read \(Plural.count(list.omitted, "email")). The Relic CLI lists \(list.omitted == 1 ? "it" : "them").")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        case .failed(.unsupportedCLI):
            OutdatedCLIRow()
        case .failed(let error):
            FailureBox(title: "Allowed emails didn’t load", message: error.brief, fillsRow: true) {
                Task { await load() }
            }
        case .idle, .loading:
            SkeletonRow(upper: 176, lower: 76, label: "Loading allowed emails")
            SkeletonRow(upper: 148, lower: 76)
            SkeletonRow(upper: 164, lower: 76)
        }
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if let failure { return .error(failure.brief) }
        if let result { return result }
        // There is nothing to explain then.
        if isOutdated { return nil }
        return .note("People outside your organizations and projects can add you or share an environment with you only after you allow their email.")
    }

    private func clearSlot() {
        failure = nil
        result = nil
    }

    // MARK: Actions

    private var canAllow: Bool {
        state == .ready && !store.isChanging && AllowedEmail.canBeSent(email)
    }

    private func load() async {
        hasAsked = true
        await store.loadAllowedEmails()
        if isOutdated { isEmailFocused = false }
    }

    private func allow() {
        guard canAllow, !isAllowing else { return }
        let store = store, typed = email
        clearSlot()
        Task {
            switch await environment.actions.run(.allowingEmail, { try await store.allowEmail(typed) }) {
            case .success(let answer)?:
                email = ""
                result = answer.hasKeys
                    ? .note("\(answer.email) is allowed.")
                    : .warning("\(answer.email) is allowed, but nobody can share with you until you set a master password.")
            case .failure(let error)?:
                failure = error
            case nil:
                // The app locked, and the sheet is closed.
                return
            }
            focusField()
        }
    }

    private func remove(_ allowed: AllowedEmail) {
        guard !store.isChanging else { return }
        let store = store, id = allowed.id, wasFocused = isEmailFocused
        clearSlot()
        Task {
            switch await environment.actions.run(.disallowingEmail(id), { try await store.disallowEmail(id) }) {
            case .success?:
                result = .note("\(allowed.email) was removed. Shares that exist stay.")
            case .failure(let error)?:
                failure = error
            case nil:
                return
            }
            if wasFocused { focusField() }
        }
    }

    /// The field was disabled while the command ran, which takes the keyboard from it. It takes it
    /// back in the next turn.
    private func focusField() {
        Task { isEmailFocused = !isOutdated }
    }
}

private struct AllowedEmailRow: View {
    let environment: AppEnvironment
    let allowed: AllowedEmail
    let onRemove: @MainActor () -> Void

    var body: some View {
        let day = VaultFormat.day(allowed.allowedAt)
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: allowed.email)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(Color.primary)
                    .truncationMode(.middle)
                Text(verbatim: day)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .help(allowed.email)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(allowed.email), \(day)"))
            removeButton
        }
    }

    private var removeButton: some View {
        let isRemoving = environment.actions.busy == .disallowingEmail(allowed.id)
        let label = isRemoving ? "Removing \(allowed.email)" : "Remove \(allowed.email)"
        return Button {
            if !isRemoving { onRemove() }
        } label: {
            BusyLabel(
                title: "Remove", isBusy: isRemoving, shape: .bits, size: 14, dotColor: .secondary, busyLabel: label
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRemoving && environment.projects.isChanging)
        .accessibilityLabel(Text(verbatim: label))
    }
}
