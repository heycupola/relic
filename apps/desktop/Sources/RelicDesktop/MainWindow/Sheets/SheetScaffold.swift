import AppKit
import RelicDesktopCore
import SwiftUI

/// A button of a sheet's bottom row.
struct SheetAction {
    let title: String
    var isEnabled = true
    /// True while this button's command runs. It then shows dots in the place of its title.
    var isBusy = false
    var busyShape = DotShape.bits
    var busyLabel = "Saving"
    let perform: @MainActor () -> Void

    /// "Open Dashboard", for a reason that names a plan. The CLI's link is behind the button and
    /// not in the sentence.
    static func openDashboard(for failure: VaultError?) -> SheetAction? {
        guard let link = failure?.dashboardLink else { return nil }
        return SheetAction(title: "Open Dashboard") {
            NSWorkspace.shared.open(link)
        }
    }
}

/// The shape of every sheet of a project: the title with the place under it, a group of rows,
/// and at the bottom a slot of three lines over the buttons. Nothing in it changes its height,
/// so with the sheet's fixed size the buttons stay where they are.
struct SheetScaffold<Rows: View>: View {
    let title: AttributedString
    /// Where the change happens, such as "shop-api · production".
    var place: String?
    /// One control between the title and the rows, which stays there while the rows scroll. It says
    /// which of two things the sheet does, or is the field of a sheet whose rows are a list.
    var accessory: AnyView?
    let slot: SheetSlot?
    /// The button at the leading bottom edge, such as "Open Dashboard".
    var leading: SheetAction?
    let action: SheetAction
    /// True while the sheet's command runs. The rows and "Cancel" are disabled until it has answered.
    let isRunning: Bool
    /// False for rows with commands of their own: a button that shows dots isn't dimmed, and the
    /// sheet disables the others itself.
    var disablesRows = true
    /// True when `rows` are sections of their own, for a sheet with more than one group.
    var hasOwnSections = false
    /// "Back" in the second step of a sheet. The cancel key is then that step back.
    var cancelTitle = "Cancel"
    /// False for a sheet that can only be finished, such as one that shows a token once.
    var hasCancel = true
    let onCancel: @MainActor () -> Void
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        VStack(spacing: 0) {
            header
            if let accessory {
                accessory
                    .padding(.horizontal, 20)
                    .padding(.top, 12)
                    .disabled(isRunning)
            }
            // The form takes the height that the other two parts leave.
            Form {
                if hasOwnSections {
                    rows()
                } else {
                    Section {
                        rows()
                    }
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .disabled(isRunning && disablesRows)

            VStack(spacing: 14) {
                SheetSlotView(slot: slot)
                buttons
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(1)
                .truncationMode(.middle)
                .help(String(title.characters))
                .accessibilityAddTraits(.isHeader)
            if let place {
                Text(place)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .help(place)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 18)
    }

    private var buttons: some View {
        HStack(spacing: 10) {
            if let leading {
                Button(action: leading.perform) {
                    BusyLabel(
                        title: leading.title, isBusy: leading.isBusy, shape: leading.busyShape, size: 18,
                        dotColor: .secondary, busyLabel: leading.busyLabel
                    )
                }
                .disabled(!leading.isEnabled && !leading.isBusy)
            }
            Spacer()
            if hasCancel {
                Button(action: onCancel) {
                    Text(cancelTitle)
                        .frame(minWidth: RelicTheme.largeButtonLabelWidth(76))
                }
                .keyboardShortcut(.cancelAction)
                .disabled(isRunning)
            }
            // Not disabled while its command runs: the dots are white, for the violet button.
            Button(action: action.perform) {
                BusyLabel(
                    title: action.title, isBusy: action.isBusy, shape: action.busyShape, size: 18,
                    busyLabel: action.busyLabel
                )
                .frame(minWidth: RelicTheme.largeButtonLabelWidth(76))
            }
            .buttonStyle(.borderedProminent)
            .tint(RelicTheme.electric)
            .keyboardShortcut(.defaultAction)
            .disabled(!action.isEnabled && !action.isBusy)
        }
        .controlSize(.large)
    }
}

enum SheetMetrics {
    /// What a sheet's height gets on top of the design's. The design measured a mock whose group
    /// has 12 points above it and 8 below. The system's grouped form keeps about 20 on both
    /// sides, and a form that is a few points short scrolls.
    static let formAllowance: CGFloat = 16
}

/// A sheet's title with a name in it, such as "Edit SESSION_SECRET". A key is set in the
/// monospaced font, as it is everywhere else.
enum SheetTitle {
    static func plain(_ text: String) -> AttributedString {
        AttributedString(text)
    }

    static func naming(_ lead: String, key: String) -> AttributedString {
        var title = AttributedString(lead + " ")
        var name = AttributedString(key)
        name.swiftUI.font = RelicTheme.keyTitleFont
        title.append(name)
        return title
    }
}
