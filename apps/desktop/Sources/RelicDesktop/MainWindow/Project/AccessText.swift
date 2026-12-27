import Foundation
import RelicDesktopCore
import SwiftUI

/// How a request to read values, and the grant that it becomes, read in a row and in a sentence.
/// Names, keys and reasons come from Relic's server, and Core has made them safe to show.
@MainActor
enum AccessText {
    /// Who a row is about: the name, or the email, or "You".
    static func person(of request: AccessRequest) -> String {
        if request.isMine { return "You" }
        return request.requester?.name ?? request.requester?.email ?? "Somebody"
    }

    /// Somebody else in a sentence, by the address: two people can have one name.
    static func address(of request: AccessRequest) -> String {
        request.requester?.email ?? request.requester?.name ?? "somebody"
    }

    /// The keys inside a sentence for VoiceOver: "all secrets in payments", or every key by its name.
    static func spokenKeys(of request: AccessRequest) -> String {
        let text = everyKey(of: request)
        return request.allKeys ? text.prefix(1).lowercased() + text.dropFirst() : text
    }

    /// Every key of a request whose row names only the first two. Nil when the row names them all.
    static func shortenedKeys(of request: AccessRequest) -> String? {
        !request.allKeys && request.keys.count > 3 ? everyKey(of: request) : nil
    }

    static func keys(of request: AccessRequest) -> String {
        keys(request.keys, all: request.allKeys, folder: request.folder)
    }

    /// "All secrets", "All secrets in payments", "STRIPE_SECRET_KEY", and for more than three keys
    /// "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and 4 more".
    static func keys(_ keys: [String], all: Bool, folder: String?) -> String {
        if all { return folder.map { "All secrets in \($0)" } ?? "All secrets" }
        let named = keys.count > 3
            ? "\(keys[0]), \(keys[1]) and \(keys.count - 2) more"
            : keys.joined(separator: ", ")
        return folder.map { "\(named) in \($0)" } ?? named
    }

    static func everyKey(of request: AccessRequest) -> String {
        everyKey(request.keys, all: request.allKeys, folder: request.folder)
    }

    /// Every key by its name, for the pointer and for VoiceOver where a row names only the first.
    static func everyKey(_ keys: [String], all: Bool, folder: String?) -> String {
        if all { return self.keys(keys, all: all, folder: folder) }
        let named = keys.joined(separator: ", ")
        return folder.map { "\(named) in \($0)" } ?? named
    }

    /// "1 hour", "30 minutes". A time that is no whole number of hours is said in minutes.
    static func duration(_ seconds: TimeInterval) -> String {
        let minutes = max(1, Int((seconds / 60).rounded()))
        return minutes % 60 == 0 ? Plural.count(minutes / 60, "hour") : Plural.count(minutes, "minute")
    }

    /// When a grant ends: "4:02 PM" today, else "tomorrow at 9:14 AM" or "Dec 28 at 9:14 AM".
    static func end(_ date: Date, now: Date) -> String {
        let calendar = Calendar.current
        let time = date.formatted(date: .omitted, time: .shortened)
        if calendar.isDate(date, inSameDayAs: now) { return time }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
           calendar.isDate(date, inSameDayAs: tomorrow) {
            return "tomorrow at \(time)"
        }
        return "\(VaultFormat.shortDay(date, now: now)) at \(time)"
    }

    /// The second line of a row: what is asked for or granted, in the monospaced font when it
    /// names keys, then the rest. What is not normal about the request follows in the warning colour.
    static func line(keys request: AccessRequest, rest: String, exceptions: [String] = [],
                     warning: Color) -> AttributedString {
        var line = AttributedString(keys(of: request))
        if !request.allKeys { line.swiftUI.font = RelicTheme.monoDataFont }
        line.append(AttributedString(" · \(rest)"))
        for exception in exceptions {
            var run = AttributedString(" · \(exception)")
            run.swiftUI.foregroundColor = warning
            line.append(run)
        }
        return line
    }
}

extension AccessDuration {
    /// As the "For" pop-ups name it.
    var title: String {
        switch self {
        case .m15: "15 minutes"
        case .m30: "30 minutes"
        case .h1: "1 hour"
        case .h2: "2 hours"
        case .h4: "4 hours"
        case .h8: "8 hours"
        case .h24: "24 hours"
        }
    }

    var seconds: TimeInterval {
        switch self {
        case .m15: 15 * 60
        case .m30: 30 * 60
        case .h1: 3_600
        case .h2: 2 * 3_600
        case .h4: 4 * 3_600
        case .h8: 8 * 3_600
        case .h24: 24 * 3_600
        }
    }
}
