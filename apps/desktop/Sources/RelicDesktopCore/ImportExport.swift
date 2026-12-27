import Foundation

/// An environment, or one of its folders, by ID. `import` and `export` take IDs, so a name that isn't
/// unique or can't be an argument doesn't matter.
public struct EnvironmentPlace: Hashable, Sendable {
    public let projectID: String
    public let environmentID: String
    /// Nil for the root, and for `export` the root with every folder.
    public let folderID: String?

    public init(projectID: String, environmentID: String, folderID: String? = nil) {
        self.projectID = projectID
        self.environmentID = environmentID
        self.folderID = folderID
    }
}

/// What an import does with a secret that exists with another value, scope or type.
public enum ExistingSecrets: Hashable, Sendable {
    case keep
    /// The old values stay in the history.
    case replace
}

/// What an import would do. Every text is safe to show, and every text is a piece of the file: a broken
/// one can make a part of a value look like a name. Only the sheet that asked for the plan shows it.
public struct ImportPlan: Equatable, Sendable {
    /// A line or an entry that is left out.
    public struct Invalid: Equatable, Sendable {
        /// "line 6", "entry #2", or what stood in the place of a name.
        public let key: String
        public let reason: String

        public init(key: String, reason: String) {
            self.key = key
            self.reason = reason
        }
    }

    public let environment: String
    /// Nil for the root.
    public let folder: String?
    /// New names, in the order of the file.
    public let created: [String]
    /// Names that exist with another value, scope or type.
    public let conflicts: [String]
    /// How many are the same already.
    public let unchanged: Int
    public let invalid: [Invalid]

    public init(environment: String, folder: String? = nil, created: [String] = [], conflicts: [String] = [],
                unchanged: Int = 0, invalid: [Invalid] = []) {
        self.environment = environment
        self.folder = folder
        self.created = created
        self.conflicts = conflicts
        self.unchanged = unchanged
        self.invalid = invalid
    }

    /// How many secrets an import with this choice writes.
    public func writes(_ existing: ExistingSecrets) -> Int {
        created.count + (existing == .replace ? conflicts.count : 0)
    }

    /// True when a line of a `.env` file is no assignment. The lines of a value without quotes look like that,
    /// and the CLI's reason doesn't say so.
    public var hasLinesWithoutAssignment: Bool {
        invalid.contains { $0.reason == "Expected KEY=value" }
    }
}

/// What an import did, in numbers.
public struct ImportResult: Equatable, Sendable {
    public let created: Int
    public let updated: Int
    /// Existing secrets that were kept.
    public let skipped: Int
    public let unchanged: Int
    public let invalid: Int

    public init(created: Int = 0, updated: Int = 0, skipped: Int = 0, unchanged: Int = 0, invalid: Int = 0) {
        self.created = created
        self.updated = updated
        self.skipped = skipped
        self.unchanged = unchanged
        self.invalid = invalid
    }

    public var written: Int { created + updated }
}

/// Decodes `relic import --json`, of a dry run and of an import.
enum ImportDecoder {
    /// An environment holds 1,024 secrets.
    static let maxEntries = 5_000

    private struct Raw: Decodable {
        struct Invalid: Decodable {
            let key: String
            let reason: String
        }

        let status: String
        let projectId: String
        let environment: String
        let folder: String?
        let created: [String]
        let updated: [String]
        let unchanged: [String]
        let skipped: [String]
        let conflicts: [String]
        let invalid: [Invalid]
    }

    static func decodePlan(_ data: Data, expecting place: EnvironmentPlace, maxBytes: Int) throws(VaultListDecodingError) -> ImportPlan {
        let raw = try decode(data, status: "planned", expecting: place, maxBytes: maxBytes)
        guard raw.created.count + raw.conflicts.count + raw.unchanged.count + raw.invalid.count <= maxEntries else {
            throw .tooManyItems
        }
        return ImportPlan(
            environment: CLIDocument.label(raw.environment), folder: raw.folder.map(CLIDocument.label),
            created: raw.created.map(CLIDocument.label), conflicts: raw.conflicts.map(CLIDocument.label),
            unchanged: raw.unchanged.count,
            invalid: raw.invalid.map { .init(key: CLIDocument.label($0.key), reason: CLIDocument.label($0.reason)) })
    }

    static func decodeResult(_ data: Data, expecting place: EnvironmentPlace, maxBytes: Int) throws(VaultListDecodingError) -> ImportResult {
        let raw = try decode(data, status: "imported", expecting: place, maxBytes: maxBytes)
        // Never sent without a choice while there are conflicts, and the CLI refuses that too.
        guard raw.conflicts.isEmpty else { throw .invalidField("conflicts") }
        return ImportResult(created: raw.created.count, updated: raw.updated.count, skipped: raw.skipped.count,
                            unchanged: raw.unchanged.count, invalid: raw.invalid.count)
    }

    private static func decode(_ data: Data, status: String, expecting place: EnvironmentPlace,
                               maxBytes: Int) throws(VaultListDecodingError) -> Raw {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard raw.status == status else { throw .invalidField("status") }
        guard raw.projectId == place.projectID else { throw .invalidField("projectId") }
        // The names are the stored ones, and the app sent IDs.
        guard (raw.folder == nil) == (place.folderID == nil) else { throw .invalidField("folder") }
        return raw
    }
}

/// What the app says about an export that worked.
public struct ExportReport: Equatable, Sendable {
    /// A `.env` file has a key more than once, because it is in more than one folder. JSON names the folders.
    public let repeatsKeys: Bool

    public init(repeatsKeys: Bool = false) {
        self.repeatsKeys = repeatsKeys
    }
}

public enum ExportFormat: String, CaseIterable, Sendable {
    case dotenv
    case json

    public var fileExtension: String {
        switch self {
        case .dotenv: "env"
        case .json: "json"
        }
    }

    /// What the save panel suggests: "production.env", or "production-payments.env" for a folder.
    public func fileName(environment: ListedName, folder: ListedName? = nil) -> String {
        let name = [environment, folder].compactMap { $0?.display }.joined(separator: "-")
        // "/" separates folders and ":" is shown as "/". A leading dot would hide the file.
        var base = String(name.map { "/:\\".contains($0) ? "-" : $0 }.drop { $0 == "." || $0.isWhitespace })
        // A file name has at most 255 bytes, and the CLI's temporary file has 42 more than this one.
        while base.utf8.count > 200 { base.removeLast() }
        return "\(base.isEmpty ? "environment" : base).\(fileExtension)"
    }

    /// The name after the format was changed to this one. An extension of another kind stays.
    public func renaming(_ fileName: String) -> String {
        var name = fileName
        for format in Self.allCases where format != self && name.lowercased().hasSuffix(".\(format.fileExtension)")
            && name.count > format.fileExtension.count + 1 {
            name.removeLast(format.fileExtension.count + 1)
        }
        return name.lowercased().hasSuffix(".\(fileExtension)") ? name : "\(name).\(fileExtension)"
    }
}
