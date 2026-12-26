import Foundation

/// A name that people chose and the CLI printed. `exact` is what goes back to the CLI,
/// `display` is what a person may see. They differ when the name holds characters that could spoof it.
public struct ListedName: Hashable, Sendable {
    /// The CLI has no maximum for a listed name. Longer ones are shown, cut, and never sent.
    public static let maxBytes = 1024

    public let exact: String
    public let display: String

    public init(_ exact: String) {
        self.exact = exact
        self.display = VaultListDecoder.displaySafe(String(exact.prefix(Self.maxBytes)))
    }

    /// False when the exact name can't be an argument. Such an object can only be addressed by its ID.
    public var isAddressable: Bool { Self.isArgument(exact) }

    /// Whether a string can be sent as an argument without changing or ending early.
    static func isArgument(_ text: String) -> Bool {
        !text.isEmpty && text.utf8.count <= maxBytes
            && !text.unicodeScalars.contains { $0.properties.generalCategory == .control }
    }

    /// The order of names in every list: `KEY_2` is before `KEY_10`.
    static func isBefore(_ left: ListedName, _ right: ListedName) -> Bool {
        switch left.display.localizedStandardCompare(right.display) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: left.exact < right.exact
        }
    }
}
