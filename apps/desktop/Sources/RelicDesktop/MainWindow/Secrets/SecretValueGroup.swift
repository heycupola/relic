import RelicDesktopCore
import SwiftUI

/// What the Value group of a secret shows, read from the one place that can hold a value.
struct SecretValueBox {
    /// What runs between a click and the value.
    enum Wait {
        case touchID
        case decrypting

        var shape: DotShape { self == .touchID ? .atom : .lock }
        var label: String { self == .touchID ? "Waiting for Touch ID" : "Decrypting" }
    }

    /// What stands where "Show" and "Copy" are while a protected environment keeps the value back.
    enum Gate: Equatable {
        /// The requests and grants are on their way.
        case checking
        /// They didn't load.
        case retry
        case request
        case override
    }

    var showWait: Wait?
    var copyWait: Wait?
    var shown: (secret: RevealedSecret, until: Date)?
    /// Why the value wasn't shown or copied.
    var failure: String?
    /// Why the value can't be shown now. "Show" and "Copy" are not there then.
    var barrier: String?
    /// What the person can do about it.
    var gate: Gate?
    /// When the grant ends that the value is read through.
    var accessEnd: Date?

    @MainActor
    init(context: SecretContext, access: ReadAccess, state: SecretRevealer.State, actions: ProjectActions,
         now: Date) {
        let ref = context.ref
        let environmentName = context.environment.name.display
        let projectName = context.project.name.display
        barrier = context.valueBarrier?.sentence(environment: environmentName)
        guard barrier == nil else { return }
        switch access {
        case .open:
            break
        case .granted(let grant):
            accessEnd = grant.endsAt
        case .checking:
            gate = .checking
            return
        case .unknown(let error):
            gate = .retry
            barrier = "Couldn’t check your access to \(environmentName). \(error.brief)"
            return
        case .none(alone: false):
            gate = .request
            barrier = "\(environmentName) is protected. Its values can be read for a limited time after another member approves."
            return
        case .none(alone: true):
            gate = .override
            barrier = "\(environmentName) is protected and \(projectName) has no other member, so reading a value needs an override."
            return
        case .requested(let request):
            gate = .override
            let asked = request.createdAt.map { "Access requested \(VaultFormat.moment($0, now: now))." } ?? "Access requested."
            barrier = "\(asked) Another member of \(projectName) has to approve it."
            return
        }
        switch state {
        case .authenticating(.show(ref)): showWait = .touchID
        case .loading(.show(ref)): showWait = .decrypting
        case .authenticating(.copy(ref)): copyWait = .touchID
        case .loading(.copy(ref)): copyWait = .decrypting
        case .shown(.value(ref, let secret), let until): shown = (secret, until)
        case .failed(.show(ref), let error): fail(error, "The value didn’t load.", context, actions)
        case .failed(.copy(ref), let error): fail(error, "The value wasn’t copied.", context, actions)
        case .hidden, .authenticating, .loading, .shown, .failed: break
        }
    }

    @MainActor
    private mutating func fail(_ error: VaultError, _ outcome: String, _ context: SecretContext,
                               _ actions: ProjectActions) {
        switch error {
        case .authenticationCancelled:
            // The person knows what they did.
            break
        case .protectedEnvironment where context.environment.isProtected == nil:
            // A CLI that doesn't report protection refuses when it is asked.
            barrier = ValueBarrier.protected.sentence(environment: context.environment.name.display)
        default:
            // With a grant that has just ended this is the CLI's sentence, until the list is back.
            failure = actions.missingSentence(error, context) ?? "\(outcome) \(error.brief)"
        }
    }
}

/// The first row of the Value group: the label, the countdown while a value is shown, and the
/// two buttons. Each button's title gives its place to dots while its own request runs.
struct SecretValueRow: View {
    let environment: AppEnvironment
    let context: SecretContext
    let box: SecretValueBox
    let now: Date

    var body: some View {
        LabeledContent {
            HStack(spacing: 6) {
                switch box.gate {
                case .checking?:
                    EmptyView()
                case .retry?:
                    Button("Try Again", action: checkAgain)
                case .request?:
                    accessButton("Request Access…", .request)
                case .override?:
                    accessButton("Override…", .override)
                case nil:
                    if box.barrier == nil {
                        showButton
                        copyButton
                    }
                }
            }
            .controlSize(.small)
        } label: {
            HStack(spacing: 8) {
                Text("Value")
                if let shown = box.shown {
                    ValueCountdown(until: shown.until)
                } else if let end = box.accessEnd {
                    // The countdown has the place while a value is shown.
                    Text(verbatim: "Access until \(AccessText.end(end, now: now))")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .frame(minHeight: 22)
    }

    /// Opens the access sheet on a request or on an override, where "Show" stands otherwise.
    private func accessButton(_ title: String, _ mode: AccessMode) -> some View {
        Button(title) {
            environment.router.present(.access(context.ref, mode))
        }
        .disabled(environment.projects.isChanging)
    }

    private func checkAgain() {
        let projectID = context.project.id
        Task { await environment.projects.loadAccess(ofProject: projectID) }
    }

    private var showButton: some View {
        Button {
            environment.actions.toggleValue(of: context)
        } label: {
            BusyLabel(
                title: box.shown == nil ? "Show" : "Hide",
                isBusy: box.showWait != nil,
                shape: box.showWait?.shape ?? .atom,
                size: 14,
                dotColor: .secondary,
                busyLabel: box.showWait?.label ?? ""
            )
            .frame(minWidth: RelicTheme.smallButtonLabelWidth(46))
        }
        .disabled(box.copyWait != nil)
        .accessibilityLabel(box.shown == nil ? "Show Value" : "Hide Value")
    }

    private var copyButton: some View {
        Button {
            environment.actions.copyValue(of: context)
        } label: {
            BusyLabel(
                title: "Copy",
                isBusy: box.copyWait != nil,
                shape: box.copyWait?.shape ?? .atom,
                size: 14,
                dotColor: .secondary,
                busyLabel: box.copyWait?.label ?? ""
            )
            .frame(minWidth: RelicTheme.smallButtonLabelWidth(44))
        }
        .disabled(box.showWait != nil)
        .accessibilityLabel("Copy Value")
    }
}

/// The second row of the Value group: four lines that hold bullets, the value, or the reason
/// there is none. Its height is the same in every state.
struct SecretValueWell: View {
    static let height: CGFloat = 64

    let box: SecretValueBox
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .frame(height: Self.height, alignment: .top)
            .onChange(of: box.shown != nil) { _, isShown in
                Announcer.announce(isShown ? "Value shown. It hides in 30 seconds." : "Value hidden")
            }
    }

    @ViewBuilder
    private var content: some View {
        if let shown = box.shown {
            // The hint counts down. The value's own view is not built again for it.
            let value = RevealedValueView(value: shown.secret.value)
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                value.accessibilityHint(Text(verbatim: ValueCountdown.text(until: shown.until, now: timeline.date)))
            }
        } else if box.gate == .checking {
            VStack(alignment: .leading, spacing: 8) {
                skeletonBar(width: 232)
                skeletonBar(width: 168)
            }
            .padding(.top, 4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Checking your access")
        } else if let sentence = box.barrier {
            WellNote(sentence: sentence, color: Color.secondary)
        } else if let sentence = box.failure {
            WellNote(sentence: sentence, color: RelicTheme.error(for: colorScheme))
        } else {
            HiddenValueBullets()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Value")
                .accessibilityValue("hidden")
        }
    }

    private func skeletonBar(width: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: 8)
    }
}

/// The sentence that stands in a well where a value would: why there is none, or why it didn't load.
struct WellNote: View {
    let sentence: String
    let color: Color

    var body: some View {
        Text(sentence)
            .font(RelicTheme.metaFont)
            .foregroundStyle(color)
            .lineLimit(4)
            // Four lines can cut a long sentence of the CLI.
            .help(sentence)
    }
}

/// Always 24, whatever the value's length.
struct HiddenValueBullets: View {
    var body: some View {
        Text(verbatim: String(repeating: "•", count: 24))
            .font(.system(size: 14))
            .tracking(1.5)
            .foregroundStyle(.secondary)
            .lineLimit(1)
    }
}

/// A stored value as it is: line breaks kept, nothing trimmed, nothing reformatted. It scrolls
/// inside four lines. It can't be selected as text, because only "Copy" marks the clipboard entry
/// and clears it.
///
/// The plaintext is made here and nowhere else in the views, once for as long as the value is
/// shown: a view around this one that draws again doesn't make it again.
struct RevealedValueView: View {
    let value: SecretValue
    /// What VoiceOver calls it.
    var label = "Value"

    var body: some View {
        let plaintext = value.reveal()
        ScrollView(.vertical) {
            Text(verbatim: plaintext)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .textSelection(.disabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(height: SecretValueWell.height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(Text(verbatim: plaintext))
    }
}

/// "Hides in 24 seconds", counting down to the moment that the store hides the value.
struct ValueCountdown: View {
    let until: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { timeline in
            Text(verbatim: Self.text(until: until, now: timeline.date))
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .monospacedDigit()
                .lineLimit(1)
        }
    }

    static func text(until: Date, now: Date) -> String {
        let seconds = max(1, Int(until.timeIntervalSince(now).rounded(.up)))
        return "Hides in \(Plural.count(seconds, "second"))"
    }
}
