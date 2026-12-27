import RelicDesktopCore
import SwiftUI

/// Asks for access to the values of a protected environment, or takes it without approval. One
/// sheet for both, because the person chooses between them: a request waits for another member,
/// an override works now and tells every owner why.
struct AccessSheet: View {
    static let size = CGSize(width: 480, height: 332)

    let environment: AppEnvironment
    let context: SecretContext
    /// Why "Request" can't be chosen. Nil when it can.
    let requestBlock: String?

    @State private var mode: AccessMode
    @State private var allKeys: Bool
    @State private var duration: AccessDuration
    @State private var reason = ""
    @State private var failure: VaultError?
    @State private var isRunning = false
    @FocusState private var isReasonFocused: Bool

    init(environment: AppEnvironment, context: SecretContext, mode: AccessMode, requestBlock: String?) {
        self.environment = environment
        self.context = context
        self.requestBlock = requestBlock
        let mode = requestBlock == nil ? mode : AccessMode.override
        _mode = State(initialValue: mode)
        _allKeys = State(initialValue: !Self.canName(context.secret))
        _duration = State(initialValue: Self.firstDuration(of: mode))
    }

    private var store: ProjectStore { environment.projects }

    /// A key that the CLI doesn't take as an argument can only be asked for with every secret of its place.
    private static func canName(_ secret: ProjectSecret) -> Bool {
        SecretKeyRule.violation(of: secret.key.exact) == nil
    }

    private static func firstDuration(of mode: AccessMode) -> AccessDuration {
        mode == .request ? .h1 : .m30
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Access to \(context.environment.name.display)"),
            place: place,
            accessory: AnyView(modePicker),
            slot: slot,
            action: action,
            isRunning: isRunning,
            onCancel: { environment.router.closeSheet() }
        ) {
            keysRow
            durationRow
            TextField("Reason", text: $reason, prompt: Text(mode == .request ? "What you need it for (optional)" : "Why this can’t wait"))
                .autocorrectionDisabled()
                .focused($isReasonFocused)
        }
        // The answer of an override is access. No key may close the sheet under it.
        .interactiveDismissDisabled(isRunning)
        .onAppear { isReasonFocused = true }
        .onChange(of: mode) { _, mode in
            failure = nil
            duration = Self.firstDuration(of: mode)
        }
        .onChange(of: allKeys) { failure = nil }
        .onChange(of: duration) { failure = nil }
        .onChange(of: reason) { failure = nil }
    }

    // MARK: Title and rows

    /// The project, and the folder's place for a secret in a folder: a grant is for one place.
    private var place: String {
        let project = context.project.name.display
        return context.secret.folder == nil ? project : "\(project) · \(context.place)"
    }

    /// With a reason why a request can't be sent, only the override is left.
    private var modePicker: some View {
        Picker("Kind of access", selection: $mode) {
            Text("Request").tag(AccessMode.request)
            Text("Override").tag(AccessMode.override)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .fixedSize()
        .frame(maxWidth: .infinity)
        .disabled(requestBlock != nil)
        .modifier(OptionalHelp(text: requestBlock))
    }

    private var keysRow: some View {
        Picker("Keys", selection: $allKeys) {
            if Self.canName(context.secret) {
                Text(verbatim: context.secret.key.display).tag(false)
            }
            Text(verbatim: "All secrets in \(context.place)").tag(true)
        }
    }

    private var durationRow: some View {
        Picker("For", selection: $duration) {
            ForEach(mode == .request ? AccessDuration.allCases : AccessDuration.forOverride, id: \.self) { duration in
                Text(verbatim: duration.title).tag(duration)
            }
        }
    }

    // MARK: Slot and button

    private var trimmedReason: String {
        reason.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isReasonTooLong: Bool {
        trimmedReason.count > AccessAsk.maxReasonLength
    }

    private var slot: SheetSlot {
        if isReasonTooLong {
            return .error(
                "A reason can have up to \(AccessAsk.maxReasonLength) characters. This one has \(trimmedReason.count.formatted())."
            )
        }
        if let failure { return .error(failure.brief) }
        let project = context.project.name.display
        switch mode {
        case .request:
            return .note("Another member of \(project) has to approve it. They see your email, the keys and the reason.")
        case .override:
            return .warning(
                "An override gives you access now, without approval. Every owner of \(project) gets an email with your reason, and it is written to the audit log."
            )
        }
    }

    private var action: SheetAction {
        let isFree = !store.isChanging && !isReasonTooLong
        switch mode {
        case .request:
            return SheetAction(
                title: "Send Request", isEnabled: isFree, isBusy: isRunning, busyShape: .bits, busyLabel: "Sending",
                perform: send
            )
        case .override:
            // The store asks for Touch ID or the login password before it runs the command.
            let dots = GuardedDots(store.guarded, command: .bits, label: "Overriding")
            return SheetAction(
                title: "Override", isEnabled: isFree && !trimmedReason.isEmpty, isBusy: isRunning,
                busyShape: dots.shape, busyLabel: dots.label, perform: override
            )
        }
    }

    // MARK: Actions

    private var ask: AccessAsk {
        AccessAsk(secret: context.ref, allKeys: allKeys, duration: duration, reason: trimmedReason)
    }

    private func send() {
        guard mode == .request, !isRunning, !store.isChanging, !isReasonTooLong else { return }
        let store = store, ask = ask
        isRunning = true
        failure = nil
        Task {
            switch await environment.actions.submit({ try await store.requestAccess(ask) }) {
            case .done:
                // The dots stay while the sheet closes. The Value group shows the request.
                environment.router.closeSheet()
                environment.feedback.showToast("Request sent")
            case .failed(let error):
                isRunning = false
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }

    private func override() {
        guard mode == .override, !isRunning, !store.isChanging, !isReasonTooLong, !trimmedReason.isEmpty else { return }
        let store = store, ask = ask
        isRunning = true
        failure = nil
        Task {
            switch await environment.actions.submit({ try await store.overrideProtection(ask) }) {
            case .done(let end):
                environment.router.closeSheet()
                environment.feedback.showToast("Access until \(AccessText.end(end, now: Date()))")
            case .failed(.authenticationCancelled):
                // The person knows what they did.
                isRunning = false
            case .failed(let error):
                isRunning = false
                failure = error
            case .dropped:
                isRunning = false
            }
        }
    }
}
