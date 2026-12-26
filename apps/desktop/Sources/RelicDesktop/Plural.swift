import Foundation

/// A number with its noun, as the window writes them: "1 day", "3 days", "1,024 secrets".
/// Every noun the app counts takes an "s".
enum Plural {
    static func count(_ count: Int, _ noun: String) -> String {
        "\(count.formatted()) \(count == 1 ? noun : noun + "s")"
    }
}
