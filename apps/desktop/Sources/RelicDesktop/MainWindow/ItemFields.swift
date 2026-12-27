import RelicDesktopCore
import SwiftUI

/// What the Fields group of a vault item shows, read from the one place that can hold a value.
/// The rules are a secret's: a question every time, one value on screen in the whole app, thirty
/// seconds, and the clipboard entry that clears itself.
struct ItemFieldsBox {
    /// The request that runs between a click and the value.
    struct Pending: Equatable {
        let field: String
        let isCopy: Bool
        let wait: SecretValueBox.Wait
    }

    let itemID: VaultItem.ID
    /// The revision of the detail on screen. The CLI refuses to show a field of another one.
    let revision: Int
    /// In the item's own order, without the expiry: the "Expires" row shows that date.
    let names: [String]
    var pending: Pending?
    var shown: (field: String, value: SecretValue, until: Date)?
    /// Why a value wasn't shown or copied.
    var failure: String?
    /// Why no value can be shown here. The rows have no "Show" and "Copy" then.
    var barrier: String?
    /// True for a CLI that shows a field only in Terminal. The rows then copy the command for it.
    var needsTerminal = false

    @MainActor
    init(detail: VaultItemDetail, state: SecretRevealer.State, needsTerminal: Bool) {
        itemID = detail.id
        revision = detail.revision
        names = detail.fields.filter { $0 != "expires_at" }
        if needsTerminal {
            self.needsTerminal = true
            barrier = "This Relic CLI shows a field only in Terminal. Paste the command there and confirm."
            return
        }
        guard LocalAuthenticator.isAvailable else {
            barrier = ValueBarrier.noDeviceAuthentication.sentence(environment: "")
            return
        }
        switch state {
        case .authenticating(let request):
            pending = waiting(for: request, .touchID)
        case .loading(let request):
            pending = waiting(for: request, .decrypting)
        case .shown(.field(let ref, let value), let until) where ref.itemID == itemID:
            shown = (ref.field, value, until)
        case .failed(.showField(let ref), let error) where ref.itemID == itemID:
            fail(error, field: ref.field, outcome: "shown", again: "Show")
        case .failed(.copyField(let ref), let error) where ref.itemID == itemID:
            fail(error, field: ref.field, outcome: "copied", again: "Copy")
        case .hidden, .shown, .failed:
            break
        }
    }

    func ref(of name: String) -> VaultFieldRef {
        VaultFieldRef(itemID: itemID, field: name, revision: revision)
    }

    private func waiting(for request: SecretRevealer.Request, _ wait: SecretValueBox.Wait) -> Pending? {
        switch request {
        case .showField(let ref) where ref.itemID == itemID:
            Pending(field: ref.field, isCopy: false, wait: wait)
        case .copyField(let ref) where ref.itemID == itemID:
            Pending(field: ref.field, isCopy: true, wait: wait)
        case .show, .copy, .showVersion, .copyVersion, .showField, .copyField:
            nil
        }
    }

    private mutating func fail(_ error: VaultError, field: String, outcome: String, again: String) {
        switch error {
        case .authenticationCancelled:
            // The person knows what they did.
            break
        case .reviewChanged:
            // The store has loaded the item again. The CLI's own sentence names a terminal command.
            failure = "This item changed on another device. \(again) it again."
        default:
            failure = "\(field) wasn’t \(outcome). \(error.brief)"
        }
    }
}

/// One field: its name, the countdown while its value is shown, and its two buttons. Each
/// button's title gives its place to dots while its own request runs.
struct ItemFieldRow: View {
    let environment: AppEnvironment
    let box: ItemFieldsBox
    let name: String

    var body: some View {
        LabeledContent {
            HStack(spacing: 6) {
                if box.needsTerminal {
                    commandButton
                } else if box.barrier == nil {
                    showButton
                    copyButton
                }
            }
            .controlSize(.small)
        } label: {
            HStack(spacing: 8) {
                Text(verbatim: name)
                    .font(RelicTheme.monoDataFont)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let shown = box.shown, shown.field == name {
                    ValueCountdown(until: shown.until)
                }
            }
        }
        .frame(minHeight: 22)
    }

    private var isShown: Bool { box.shown?.field == name }

    private func wait(isCopy: Bool) -> SecretValueBox.Wait? {
        guard let pending = box.pending, pending.field == name, pending.isCopy == isCopy else { return nil }
        return pending.wait
    }

    private var showButton: some View {
        let wait = wait(isCopy: false)
        return Button {
            environment.actions.toggleField(box.ref(of: name))
        } label: {
            BusyLabel(
                title: isShown ? "Hide" : "Show", isBusy: wait != nil, shape: wait?.shape ?? .atom, size: 14,
                dotColor: .secondary, busyLabel: wait?.label ?? ""
            )
            .frame(minWidth: RelicTheme.smallButtonLabelWidth(46))
        }
        // One request runs at a time, whichever field it is for.
        .disabled(box.pending != nil && wait == nil)
        .accessibilityLabel(Text(verbatim: isShown ? "Hide \(name)" : "Show \(name)"))
    }

    private var copyButton: some View {
        let wait = wait(isCopy: true)
        return Button {
            environment.actions.copyField(box.ref(of: name))
        } label: {
            BusyLabel(
                title: "Copy", isBusy: wait != nil, shape: wait?.shape ?? .atom, size: 14,
                dotColor: .secondary, busyLabel: wait?.label ?? ""
            )
            .frame(minWidth: RelicTheme.smallButtonLabelWidth(44))
        }
        .disabled(box.pending != nil && wait == nil)
        .accessibilityLabel(Text(verbatim: "Copy \(name)"))
    }

    /// Nothing when the command can't be written as plain words: the row then has its name alone.
    @ViewBuilder
    private var commandButton: some View {
        if let command = TerminalCommand.revealField(name, ofItem: box.itemID) {
            Button("Copy Command") {
                environment.actions.copyCommand(command)
            }
            .help(command)
            .accessibilityLabel(Text(verbatim: "Copy the command that shows \(name)"))
        }
    }
}

/// The last row of the Fields group: four lines that hold bullets, the value of the field that
/// is shown, or the reason there is none. Its height is the same in every state, so the group
/// never grows when a value shows.
struct ItemFieldWell: View {
    let box: ItemFieldsBox
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .frame(height: SecretValueWell.height, alignment: .top)
            .onChange(of: box.shown?.field) { _, field in
                Announcer.announce(field.map { "\($0) shown. It hides in 30 seconds." } ?? "Value hidden")
            }
    }

    @ViewBuilder
    private var content: some View {
        if let shown = box.shown {
            // The hint counts down. The value's own view is not built again for it.
            let value = RevealedValueView(value: shown.value, label: shown.field)
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                value.accessibilityHint(Text(verbatim: ValueCountdown.text(until: shown.until, now: timeline.date)))
            }
        } else if let sentence = box.barrier {
            WellNote(sentence: sentence, color: Color.secondary)
        } else if let sentence = box.failure {
            WellNote(sentence: sentence, color: RelicTheme.error(for: colorScheme))
        } else {
            HiddenValueBullets()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Field value")
                .accessibilityValue("hidden")
        }
    }
}

/// The Fields group while the item's field names load: a row for each field that an item of its
/// kind always has, then the well's space. The fields can only add rows to that.
struct ItemFieldsSkeleton: View {
    let rows: Int
    @Environment(\.colorScheme) private var colorScheme

    /// The fields that the Relic CLI requires of a kind, and one row for a kind that requires none or
    /// that the app doesn't know.
    static func rows(forKind kind: String) -> Int {
        max(1, CredentialKind(rawValue: kind)?.fields.count(where: \.isRequired) ?? 1)
    }

    var body: some View {
        ForEach(0 ..< rows, id: \.self) { index in
            bar(width: index.isMultiple(of: 2) ? 112 : 88, height: 9)
                .frame(maxWidth: .infinity, minHeight: 22, alignment: .leading)
                .modifier(SkeletonRowAccessibility(label: index == 0 ? "Loading links and fields" : nil))
        }
        bar(width: 232, height: 8)
            .padding(.top, 4)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .frame(height: SecretValueWell.height, alignment: .top)
            .accessibilityHidden(true)
    }

    private func bar(width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}

/// One row of a skeleton says that the content is on its way. The others say nothing.
private struct SkeletonRowAccessibility: ViewModifier {
    let label: String?

    func body(content: Content) -> some View {
        if let label {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
        } else {
            content.accessibilityHidden(true)
        }
    }
}
