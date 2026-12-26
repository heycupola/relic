import RelicDesktopCore
import SwiftUI

/// Whose rotation policy the sheet sets.
enum RotationSubject {
    case secret(SecretContext)
    case environment(ProjectEnvironment, in: Project)

    var title: AttributedString {
        switch self {
        case .secret(let context):
            SheetTitle.naming("Rotation Policy for", key: context.secret.key.display)
        case .environment(let environment, _):
            SheetTitle.plain("Rotation Policy for \(environment.name.display)")
        }
    }

    var place: String {
        switch self {
        case .secret(let context): "\(context.project.name.display) · \(context.place)"
        case .environment(_, let project): project.name.display
        }
    }

    /// The policy that the secret or the environment has of its own now.
    var ownDays: Int? {
        switch self {
        case .secret(let context): context.secret.details?.rotateEveryDays
        case .environment(let environment, _): environment.rotateEveryDays
        }
    }

    /// What the field holds when the sheet opens.
    var startDays: Int {
        switch self {
        case .secret(let context): ownDays ?? context.environment.rotateEveryDays ?? 90
        case .environment: ownDays ?? 90
        }
    }

    var note: String {
        switch self {
        case .secret(let context):
            let first = "Relic marks the secret when its value is older than this. It doesn’t change the value."
            guard let days = context.environment.rotateEveryDays else { return first }
            let policy = "\(context.environment.name.display)’s \(Plural.count(days, "day"))"
            return "\(first)\nThis replaces \(policy) for this secret."
        case .environment:
            return "Relic marks a secret when its value is older than this. It doesn’t change any value.\n"
                + "A secret with its own policy keeps it."
        }
    }

    /// Nil removes the policy. A secret then follows its environment again.
    @MainActor
    func setPolicy(_ days: Int?, in store: ProjectStore) async throws {
        switch self {
        case .secret(let context):
            try await store.setRotationPolicy(of: context.ref, everyDays: days)
        case .environment(let environment, _):
            try await store.setRotationPolicy(ofEnvironment: environment.id, everyDays: days)
        }
    }
}

/// Sets how old a value may get before Relic marks it, for one secret or for an environment.
struct RotationSheet: View {
    static let size = CGSize(width: 420, height: 224)

    private enum Command {
        case save
        case remove
    }

    let environment: AppEnvironment
    let subject: RotationSubject

    /// Digits only. A field with a number format would tell its value only when it is left.
    @State private var daysText: String
    @State private var failure: VaultError?
    @State private var running: Command?
    @FocusState private var isDaysFocused: Bool

    init(environment: AppEnvironment, subject: RotationSubject) {
        self.environment = environment
        self.subject = subject
        _daysText = State(initialValue: String(subject.startDays))
    }

    var body: some View {
        SheetScaffold(
            title: subject.title,
            place: subject.place,
            slot: slot,
            leading: SheetAction.openDashboard(for: failure) ?? removeAction,
            action: SheetAction(
                title: "Save",
                isEnabled: canSave && !environment.projects.isChanging,
                isBusy: running == .save,
                perform: { submit(.save) }
            ),
            isRunning: running != nil,
            onCancel: { environment.router.closeSheet() }
        ) {
            LabeledContent("Rotate every") {
                HStack(spacing: 6) {
                    TextField("Rotate every", text: $daysText)
                        .labelsHidden()
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                        .frame(width: 52)
                        .focused($isDaysFocused)
                    Stepper("Rotate every", value: steppedDays, in: Self.range)
                        .labelsHidden()
                    Text("days")
                }
            }
        }
        // The field opens selected, which is what the system does for the field that takes the focus.
        .onAppear { isDaysFocused = true }
        .onChange(of: daysText) { _, typed in
            let digits = String(typed.filter { $0.isASCII && $0.isNumber }.prefix(5))
            if digits != typed { daysText = digits }
            failure = nil
        }
    }

    private static let range = RotationReportDecoder.intervalRange

    /// Nil for no number and for one that is out of range.
    private var days: Int? {
        guard let days = Int(daysText), Self.range.contains(days) else { return nil }
        return days
    }

    /// The stepper counts from the nearest number that a policy can have.
    private var steppedDays: Binding<Int> {
        Binding(
            get: { min(max(Int(daysText) ?? Self.range.lowerBound, Self.range.lowerBound), Self.range.upperBound) },
            set: { daysText = String($0) }
        )
    }

    private var canSave: Bool {
        guard let days else { return false }
        return days != subject.ownDays
    }

    private var slot: SheetSlot {
        if days == nil {
            return .error("Enter a number of days from \(Self.range.lowerBound) to \(Self.range.upperBound).")
        }
        if let failure { return .error(failure.brief) }
        return .note(subject.note)
    }

    /// Only for a policy that is there to remove.
    private var removeAction: SheetAction? {
        guard subject.ownDays != nil else { return nil }
        return SheetAction(
            title: "Remove Policy",
            isEnabled: !environment.projects.isChanging,
            isBusy: running == .remove,
            perform: { submit(.remove) }
        )
    }

    private func submit(_ command: Command) {
        guard running == nil, !environment.projects.isChanging else { return }
        let sent: Int?
        switch command {
        case .save:
            guard canSave, let days else { return }
            sent = days
        case .remove:
            sent = nil
        }
        let subject = subject
        let store = environment.projects
        running = command
        failure = nil
        Task {
            let result = await environment.actions.submit {
                try await subject.setPolicy(sent, in: store)
            }
            switch result {
            case .done:
                // The "Rotation" row, or the page's "Rotation policy" row, shows the result.
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
            case .failed(let error):
                running = nil
                failure = error
                isDaysFocused = true
            case .dropped:
                running = nil
            }
        }
    }
}
