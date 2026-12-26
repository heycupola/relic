import Foundation

/// One entry of the main window's sidebar.
public enum VaultSection: Hashable, Sendable, Identifiable {
    case all
    case review
    case kind(String)

    /// Kinds that always have a section, then the ones that show only when an item uses them.
    private static let standardKinds = ["api", "login", "secret"]
    private static let optionalKinds = ["database", "ssh", "certificate", "file", "note"]

    public var id: String {
        switch self {
        case .all: return "all"
        case .review: return "review"
        case .kind(let rawValue): return "kind:" + rawValue
        }
    }

    public var title: String {
        switch self {
        case .all: return "All Items"
        case .review: return "Review"
        case .kind(let rawValue):
            switch rawValue {
            case "api": return "API Keys"
            case "login": return "Logins"
            case "secret": return "Secrets"
            case "database": return "Databases"
            case "ssh": return "SSH Keys"
            case "certificate": return "Certificates"
            case "file": return "Files"
            case "note": return "Notes"
            default: return rawValue.capitalized
            }
        }
    }

    public var symbolName: String {
        switch self {
        case .all: return "tray.full"
        case .review: return "calendar.badge.clock"
        case .kind(let rawValue): return VaultItem.symbolName(forKind: rawValue)
        }
    }

    public func contains(_ item: VaultItem, at now: Date) -> Bool {
        switch self {
        case .all: return true
        case .review: return item.expiry?.status(at: now).needsReview == true
        case .kind(let rawValue): return item.kindRawValue == rawValue
        }
    }

    /// Kind sections in sidebar order. Unknown kinds from a newer CLI come last, by name.
    public static func kinds(in items: [VaultItem]) -> [VaultSection] {
        let present = Set(items.map(\.kindRawValue))
        let known = Set(standardKinds + optionalKinds)
        let shown = standardKinds
            + optionalKinds.filter { present.contains($0) }
            + present.subtracting(known).sorted()
        return shown.map { VaultSection.kind($0) }
    }
}

public enum VaultSort: String, CaseIterable, Sendable {
    case name
    case updated

    public var title: String {
        switch self {
        case .name: return "Name"
        case .updated: return "Date Modified"
        }
    }
}

/// What the main window's list shows for a section, a search and a sort order.
public enum VaultBrowser {
    public static func items(in items: [VaultItem], of section: VaultSection, matching query: String,
                             sortedBy sort: VaultSort, now: Date) -> [VaultItem] {
        let filtered = items.filter { section.contains($0, at: now) }
        return VaultSearch.ranked(query, in: filtered) { lhs, rhs in
            if section == .review {
                let left = lhs.expiry?.date ?? .distantFuture
                let right = rhs.expiry?.date ?? .distantFuture
                if left != right { return left < right }
            }
            return precedes(lhs, rhs, sortedBy: sort)
        }
    }

    public static func reviewCount(in items: [VaultItem], at now: Date) -> Int {
        items.filter { VaultSection.review.contains($0, at: now) }.count
    }

    private static func precedes(_ lhs: VaultItem, _ rhs: VaultItem, sortedBy sort: VaultSort) -> Bool {
        if sort == .updated, lhs.updatedAt != rhs.updatedAt { return lhs.updatedAt > rhs.updatedAt }
        let order = lhs.name.localizedStandardCompare(rhs.name)
        if order != .orderedSame { return order == .orderedAscending }
        return lhs.id < rhs.id
    }
}
