import Foundation

public enum KindFilter: String, CaseIterable, Hashable, Sendable, Identifiable {
    case all, api, login, secret

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .all: "All"
        case .api: "API"
        case .login: "Login"
        case .secret: "Secret"
        }
    }

    public func matches(_ item: VaultItem) -> Bool {
        switch self {
        case .all: true
        case .api: item.kind == .api
        case .login: item.kind == .login
        case .secret: item.kind == .secret
        }
    }
}

public enum VaultSearch {
    /// Keep text match quality first. The review filter prioritizes the earliest expiry,
    /// regardless of when the credential was edited.
    public static func results(for query: String, in items: [VaultItem], kind: KindFilter = .all,
                               reviewAt: Date? = nil) -> [VaultItem] {
        let filtered = items.filter { item in
            guard kind.matches(item) else { return false }
            guard let reviewAt else { return true }
            return item.expiry?.status(at: reviewAt).needsReview == true
        }
        func ordered(_ lhs: VaultItem, _ rhs: VaultItem) -> Bool {
            if reviewAt != nil {
                let left = lhs.expiry?.date ?? .distantFuture
                let right = rhs.expiry?.date ?? .distantFuture
                if left != right { return left < right }
            }
            return recencyThenName(lhs, rhs)
        }
        return ranked(query, in: filtered, orderedBy: ordered)
    }

    /// Items that match every word of `query`, best match first. `ordered` breaks ties, and is the
    /// whole order when the query is empty.
    static func ranked(_ query: String, in items: [VaultItem],
                       orderedBy ordered: (VaultItem, VaultItem) -> Bool) -> [VaultItem] {
        let tokens = query.split(whereSeparator: \.isWhitespace).map { normalize(String($0)) }
        guard !tokens.isEmpty else {
            return items.sorted(by: ordered)
        }
        let scored: [(VaultItem, Int)] = items.compactMap { item in
            let name = normalize(item.name)
            let kindText = normalize(item.kindDisplayName + " " + item.kindRawValue)
            var total = 0
            for token in tokens {
                if let score = score(name, token) {
                    total += score
                } else if kindText.contains(token) {
                    total += 40
                } else {
                    return nil
                }
            }
            return (item, total)
        }
        return scored.sorted { lhs, rhs in
            if lhs.1 != rhs.1 { return lhs.1 > rhs.1 }
            return ordered(lhs.0, rhs.0)
        }.map(\.0)
    }

    static func score(_ name: String, _ token: String) -> Int? {
        if name == token { return 1000 }
        if name.hasPrefix(token) { return 800 }
        let words = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        if words.contains(where: { $0.hasPrefix(token) }) { return 600 }
        if name.contains(token) { return 400 }
        return subsequenceScore(name, token)
    }

    private static func subsequenceScore(_ name: String, _ token: String) -> Int? {
        var gaps = 0
        var nameIndex = name.startIndex
        for character in token {
            guard let found = name[nameIndex...].firstIndex(of: character) else { return nil }
            gaps += name.distance(from: nameIndex, to: found)
            nameIndex = name.index(after: found)
        }
        return max(1, 200 - gaps * 5)
    }

    private static func normalize(_ string: String) -> String {
        string.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }

    private static func recencyThenName(_ lhs: VaultItem, _ rhs: VaultItem) -> Bool {
        if lhs.updatedAt != rhs.updatedAt { return lhs.updatedAt > rhs.updatedAt }
        return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
    }
}
