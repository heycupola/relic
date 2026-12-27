import Foundation

/// The name that the backend finds an environment or a folder by. A port of `slugOf` in
/// `apps/cli/lib/location.ts`, which mirrors the backend's `generateSlug`: `--folder "API Keys"` and
/// `--folder api-keys` are the same folder.
public enum NameSlug {
    public static func of(_ name: String) -> String {
        // JavaScript lowercases a final sigma in another way, and no sigma is in a slug.
        let lowercased = name.unicodeScalars.flatMap { $0.properties.lowercaseMapping.unicodeScalars }
        let trimmed = lowercased.drop(while: isSpace).reversed().drop(while: isSpace).reversed()

        var slug = String.UnicodeScalarView()
        var isInSpace = false
        for scalar in trimmed where isSpace(scalar) || isKept(scalar) {
            if !isSpace(scalar) {
                slug.append(scalar)
            } else if !isInSpace {
                slug.append("-")
            }
            isInSpace = isSpace(scalar)
        }
        return String(slug)
    }

    /// `[\w-]` in JavaScript.
    private static func isKept(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar {
        case "a"..."z", "A"..."Z", "0"..."9", "_", "-": true
        default: false
        }
    }

    /// `\s` in JavaScript, which is also what `trim()` takes off. The sets of `Character` and `CharacterSet`
    /// are others: they have U+0085 and not U+FEFF.
    private static func isSpace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
        }
    }
}

/// The secret names that only one of two environments of a project has. A secret outside of folders is compared
/// with those outside of folders, and one in a folder with the folder of the same name. Keys match exactly, as
/// in `relic check --compare`. Scope and type play no part.
public struct EnvironmentComparison: Equatable, Sendable {
    /// A secret that one of the two has and the other doesn't.
    public struct Row: Identifiable, Hashable, Sendable {
        public let key: ListedName
        /// Nil outside of folders. The folder's name in the environment that has the secret.
        public let folder: ListedName?

        public var id: SecretID { SecretID(folder: folder?.exact, key: key.exact) }
    }

    public let onlyInBase: [Row]
    public let onlyInOther: [Row]
    /// How many secrets both have.
    public let inBoth: Int
    /// Rows of the two lists that broke a rule and were left out.
    public let omitted: Int

    public init(base: SecretList, other: SecretList) {
        let baseSpots = Self.spots(of: base), otherSpots = Self.spots(of: other)
        onlyInBase = Self.rows(of: base, at: baseSpots, missingIn: Set(otherSpots))
        onlyInOther = Self.rows(of: other, at: otherSpots, missingIn: Set(baseSpots))
        inBoth = base.secrets.count - onlyInBase.count
        omitted = base.omitted + other.omitted
    }

    /// What a secret of the other environment has to share to be the same one.
    private struct Spot: Hashable {
        /// Nil outside of folders. A folder's slug can be empty.
        let folder: String?
        /// Swift compares two spellings of one text as equal, and the CLI doesn't.
        let key: [UInt8]
    }

    /// In the order of the list.
    private static func spots(of list: SecretList) -> [Spot] {
        list.secrets.map { Spot(folder: $0.folder.map { NameSlug.of($0.exact) }, key: Array($0.key.exact.utf8)) }
    }

    private static func rows(of list: SecretList, at spots: [Spot], missingIn other: Set<Spot>) -> [Row] {
        zip(list.secrets, spots)
            .filter { !other.contains($0.1) }
            .map { Row(key: $0.0.key, folder: $0.0.folder) }
            .sorted(by: isBefore)
    }

    /// Outside of folders first, then by folder, then by key.
    private static func isBefore(_ left: Row, _ right: Row) -> Bool {
        switch (left.folder, right.folder) {
        case (nil, _?): true
        case (_?, nil): false
        case (let first?, let second?) where first != second: ListedName.isBefore(first, second)
        default: ListedName.isBefore(left.key, right.key)
        }
    }
}
