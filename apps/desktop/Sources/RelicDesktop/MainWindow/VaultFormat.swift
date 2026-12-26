import Foundation
import RelicDesktopCore

/// Dates as the list and the detail pane write them.
@MainActor
enum VaultFormat {
    private static let relativeFormatter: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return formatter
    }()

    private static let modifiedFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        formatter.doesRelativeDateFormatting = true
        return formatter
    }()

    /// "in 2 weeks", "1 week ago"
    static func relative(_ date: Date, to now: Date) -> String {
        relativeFormatter.localizedString(for: date, relativeTo: now)
    }

    /// "Today at 9:14 PM", "Dec 11, 2026 at 1:15 PM"
    static func modified(_ date: Date) -> String {
        modifiedFormatter.string(from: date)
    }

    /// "Dec 18, 2026"
    static func day(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .omitted)
    }

    /// "December 18, 2026"
    static func longDay(_ date: Date) -> String {
        date.formatted(date: .long, time: .omitted)
    }

    /// "January 8, 2027 at 9:00 AM"
    static func longDayAndTime(_ date: Date) -> String {
        date.formatted(date: .long, time: .shortened)
    }

    /// "Dec 20", and "Dec 20, 2025" for a day of another year than this one.
    static func shortDay(_ date: Date, now: Date) -> String {
        let calendar = Calendar.current
        guard calendar.component(.year, from: date) == calendar.component(.year, from: now) else { return day(date) }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    /// A moment inside a sentence: "today at 9:14 AM", "yesterday at 6:40 PM", "Dec 11 at 1:15 PM".
    static func moment(_ date: Date, now: Date) -> String {
        let calendar = Calendar.current
        let time = date.formatted(date: .omitted, time: .shortened)
        if calendar.isDate(date, inSameDayAs: now) { return "today at \(time)" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
           calendar.isDate(date, inSameDayAs: yesterday) {
            return "yesterday at \(time)"
        }
        return "\(shortDay(date, now: now)) at \(time)"
    }
}

/// How an expiry reads in a list row, in the detail pane and to VoiceOver.
@MainActor
struct ExpiryText {
    enum Tone {
        case error, warning, quiet
    }

    let tone: Tone
    let symbol: String?
    /// The second line of a list row. Nil when the expiry needs no attention.
    let rowText: String?
    /// The label and the value of the detail pane's row.
    let label: String
    let value: String
    /// The whole date and time. Nil without a date.
    let tooltip: String?
    /// What VoiceOver says after the name and kind of a list row.
    let spokenStatus: String?
    /// The detail pane's row in words.
    let spokenRow: String

    /// The same without the label, for a row that says its label itself.
    var spokenValue: String {
        String(spokenRow.dropFirst(label.count + 2))
    }

    /// Nil when there is nothing to show: no expiry, or one without a date that can be read.
    init?(_ expiry: VaultExpiry?, at now: Date) {
        guard let expiry else { return nil }
        let status = expiry.status(at: now)
        guard let date = expiry.date else {
            guard status == .unreadable else { return nil }
            tone = .warning
            symbol = "exclamationmark.triangle"
            rowText = "Check certificate"
            label = "Expires"
            value = "Could not be verified"
            tooltip = nil
            spokenStatus = "could not be verified"
            spokenRow = "Expires, could not be verified"
            return
        }
        let day = VaultFormat.day(date)
        let longDay = VaultFormat.longDay(date)
        let whole = VaultFormat.longDayAndTime(date)
        let relative = VaultFormat.relative(date, to: now)
        let unverified = expiry.certificateUnreadable ? " Part of the certificate could not be verified." : ""
        switch status {
        case .expired:
            tone = .error
            symbol = "exclamationmark.circle"
            rowText = "Expired \(day)"
            label = "Expired"
            value = "\(relative) · \(day)"
            tooltip = whole + unverified
            spokenStatus = "expired \(longDay)"
            spokenRow = "Expired, \(relative), \(longDay)"
        case .dueSoon:
            tone = .warning
            symbol = "clock"
            rowText = "Due \(relative)"
            label = "Expires"
            value = "\(relative) · \(day)"
            tooltip = whole + unverified
            spokenStatus = "due \(relative)"
            spokenRow = "Expires, \(relative), \(longDay)"
        case .unreadable:
            tone = .warning
            symbol = "exclamationmark.triangle"
            rowText = "Check certificate"
            label = "Expires"
            value = "\(day) · could not be verified"
            tooltip = whole
            spokenStatus = "could not be verified"
            spokenRow = "Expires, \(longDay), could not be verified"
        case .later, .undated:
            tone = .quiet
            symbol = nil
            rowText = nil
            label = "Expires"
            value = day
            tooltip = whole
            spokenStatus = nil
            spokenRow = "Expires, \(longDay)"
        }
    }
}
