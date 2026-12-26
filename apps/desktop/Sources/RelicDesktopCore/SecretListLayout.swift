import Foundation

public enum SecretSortOrder: String, CaseIterable, Sendable {
    case name
    case dateModified
}

/// The secrets of one folder, or those without a folder.
public struct SecretGroup: Identifiable, Equatable, Sendable {
    public var id: String? { folder?.exact }
    /// Nil for the secrets without a folder.
    public let folder: ListedName?
    public let secrets: [ProjectSecret]
}

public enum SecretListLayout {
    /// `folder` nil shows the whole environment: the root first, then one group per folder that has
    /// secrets, in the order of `folders`. A folder's exact name shows that folder alone.
    /// `query` filters by key, whatever the case. A group without a match is left out.
    public static func groups(of secrets: [ProjectSecret], folders: [ProjectFolder], showing folder: String?,
                              query: String, order: SecretSortOrder) -> [SecretGroup] {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = secrets.filter { query.isEmpty || $0.key.display.range(of: query, options: .caseInsensitive) != nil }
        var byFolder = Dictionary(grouping: matches) { $0.folder }

        var names: [ListedName?] = [nil] + folders.map(\.name)
        // The project list can be older than the secrets, and then doesn't know a folder yet.
        let known = Set(names)
        names += byFolder.keys.filter { !known.contains($0) }.compactMap { $0 }.sorted(by: ListedName.isBefore)
        if let folder { names = names.filter { $0?.exact == folder } }

        return names.compactMap { name in
            byFolder.removeValue(forKey: name).map { secrets in
                SecretGroup(folder: name, secrets: secrets.sorted { isBefore($0, $1, order) })
            }
        }
    }

    private static func isBefore(_ left: ProjectSecret, _ right: ProjectSecret, _ order: SecretSortOrder) -> Bool {
        if order == .dateModified {
            // Secrets without a date come last.
            let dates = [left, right].map { $0.details?.updatedAt ?? .distantPast }
            if dates[0] != dates[1] { return dates[0] > dates[1] }
        }
        return ListedName.isBefore(left.key, right.key)
    }
}
