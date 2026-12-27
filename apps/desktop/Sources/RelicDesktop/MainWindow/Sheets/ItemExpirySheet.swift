import RelicDesktopCore
import SwiftUI

/// Sets, moves or removes the date after which Relic marks a vault item as expired. The date is
/// all it changes: no value is read or written for it.
struct ItemExpirySheet: View {
    static let size = CGSize(width: 420, height: 208)

    private enum Change {
        case saving
        case removing
    }

    let environment: AppEnvironment
    let item: VaultItem
    /// False for an item whose only date is its certificate's end. There is nothing to remove then.
    let hasOwnDate: Bool

    @State private var date: Date
    @State private var failure: VaultError?
    @State private var running: Change?

    init(environment: AppEnvironment, item: VaultItem, hasOwnDate: Bool) {
        self.environment = environment
        self.item = item
        self.hasOwnDate = hasOwnDate
        _date = State(initialValue: Self.firstDate(for: item))
    }

    /// The item's date while it is still ahead, and otherwise 90 days from now: a date that has
    /// passed is changed to a later one.
    private static func firstDate(for item: VaultItem) -> Date {
        let now = Date()
        if let date = item.expiry?.date, date > now { return date }
        let calendar = Calendar.current
        let minute = calendar.dateInterval(of: .minute, for: now)?.start ?? now
        return calendar.date(byAdding: .day, value: 90, to: minute) ?? minute.addingTimeInterval(90 * 86_400)
    }

    private var store: VaultStore { environment.store }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Expiration of “\(item.name)”"),
            slot: slot,
            leading: removal,
            action: SheetAction(
                title: "Save", isEnabled: date != stored && !store.isSaving, isBusy: running == .saving,
                busyShape: .bits, busyLabel: "Saving", perform: save
            ),
            isRunning: running != nil,
            onCancel: { environment.router.closeSheet() }
        ) {
            DatePicker("Expires", selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                .datePickerStyle(.stepperField)
                .help("Local time · \(Self.zoneName)")
        }
        // No key closes the sheet under a change that runs.
        .interactiveDismissDisabled(running != nil)
        .onChange(of: date) { failure = nil }
    }

    /// The date that the item has now, when it is one that was set.
    private var stored: Date? {
        hasOwnDate ? item.expiry?.date : nil
    }

    private static var zoneName: String {
        let zone = TimeZone.current
        return zone.localizedName(for: .generic, locale: .current) ?? zone.identifier
    }

    private var slot: SheetSlot {
        if let failure { return .error(failure.brief) }
        if item.kindRawValue == "certificate" {
            return .note(
                "Relic marks the item when this date or the certificate’s own end has passed, whichever is first, and stops delivering it to new runs. It doesn’t change any value."
            )
        }
        return .note(
            "Relic marks the item when the date has passed and stops delivering it to new runs. It doesn’t change any value."
        )
    }

    /// Only while the item has a date to remove.
    private var removal: SheetAction? {
        guard hasOwnDate else { return nil }
        return SheetAction(
            title: "Remove Expiration", isEnabled: running == nil && !store.isSaving, isBusy: running == .removing,
            busyShape: .bits, busyLabel: "Removing", perform: remove
        )
    }

    private func save() {
        guard date != stored else { return }
        set(date, as: .saving)
    }

    private func remove() {
        set(nil, as: .removing)
    }

    /// The "Expires" row of the item's page is the result, so no toast says it again.
    private func set(_ date: Date?, as change: Change) {
        guard running == nil, !store.isSaving else { return }
        let store = store, id = item.id
        running = change
        failure = nil
        Task {
            switch await environment.actions.submit({ try await store.setExpiry(date, of: id) }) {
            case .done:
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                Announcer.announce(date == nil ? "Expiration removed" : "Expiration saved")
            case .failed(let error):
                running = nil
                failure = error
            case .dropped:
                running = nil
            }
        }
    }
}
