import Foundation

/// The owner's own name for a selection of development secrets, until it expires. It has names only: the values
/// are read when somebody runs with it.
public struct Preview: Identifiable, Hashable, Sendable {
    /// Matches the name rule, so it is safe to show and to put into a command.
    public let name: String
    /// The short form of the environment's name, as the server made it. Only shown, as `folder` and `keys` are.
    public let source: String
    /// Nil for the root.
    public let folder: String?
    /// In the CLI's order.
    public let keys: [String]
    public let expiresAt: Date
    public let createdAt: Date

    public var id: String { name }

    public init(name: String, source: String, folder: String? = nil, keys: [String], expiresAt: Date, createdAt: Date) {
        self.name = name
        self.source = source
        self.folder = folder
        self.keys = keys
        self.expiresAt = expiresAt
        self.createdAt = createdAt
    }
}

/// The active previews of one project, by name.
public struct PreviewList: Equatable, Sendable {
    public var previews: [Preview]
    /// Rows that broke a rule and were left out.
    public var omitted: Int

    public init(previews: [Preview] = [], omitted: Int = 0) {
        self.previews = previews
        self.omitted = omitted
    }
}

/// A preview to make. The names and the keys are the exact ones that the CLI printed.
public struct PreviewDraft: Equatable, Sendable {
    public let name: String
    public let place: PlaceAddress
    public let keys: [String]
    public let lifetime: PreviewRules.Lifetime

    public init(name: String, place: PlaceAddress, keys: [String], lifetime: PreviewRules.Lifetime) {
        self.name = name
        self.place = place
        self.keys = keys
        self.lifetime = lifetime
    }
}

/// What Relic takes for a preview. The CLI and the server decide; this only keeps the app from sending what they
/// would refuse. From `packages/backend/convex/lib/previewSchema.ts`.
public enum PreviewRules {
    public static let maxKeys = 50
    /// Active ones.
    public static let maxPerProject = 10

    public enum NameProblem: Equatable, Sendable {
        case empty
        case form
        case reserved
        case taken

        public var message: String {
            switch self {
            case .empty: "Enter a name."
            case .form: "Use lowercase letters, digits and hyphens, 40 at most."
            case .reserved: "This name is reserved."
            case .taken: "A preview has this name."
            }
        }
    }

    /// The lifetimes that the app offers. The CLI takes any between 5 minutes and 7 days.
    public enum Lifetime: String, CaseIterable, Sendable {
        case m30 = "30m"
        case h1 = "1h"
        case h8 = "8h"
        case h24 = "24h"
        case d3 = "3d"
        case d7 = "7d"

        public var seconds: TimeInterval {
            switch self {
            case .m30: 30 * 60
            case .h1: 3_600
            case .h8: 8 * 3_600
            case .h24: 86_400
            case .d3: 3 * 86_400
            case .d7: 7 * 86_400
            }
        }
    }

    static let reservedNames: Set<String> = [
        "dev", "development", "local", "prod", "production", "staging", "stage", "test", "ci",
    ]

    /// `taken` are the names of the active previews. Nil for a name that the CLI takes. The server also refuses
    /// the name of an environment.
    public static func nameProblem(_ name: String, taken: some Sequence<String> = []) -> NameProblem? {
        if name.isEmpty { return .empty }
        guard isName(name) else { return .form }
        if reservedNames.contains(name) { return .reserved }
        return taken.contains(name) ? .taken : nil
    }

    /// `^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$|^[a-z0-9]$`
    static func isName(_ name: String) -> Bool {
        let hyphen = UInt8(ascii: "-")
        return (1...40).contains(name.utf8.count) && name.utf8.first != hyphen && name.utf8.last != hyphen
            && name.utf8.allSatisfy { isLowercase($0) || isDigit($0) || $0 == hyphen }
    }

    /// Whether a preview can take its secrets from this environment. The names are the ones that a vault link
    /// takes. Without protection as far as the CLI says: an older one doesn't report it.
    public static func isSource(_ environment: ProjectEnvironment) -> Bool {
        VaultLink.accepts(environmentNamed: environment.name.exact) && environment.isProtected != true
    }

    /// Whether a preview can hold a secret of this name: `^[A-Za-z_][A-Za-z0-9_.-]{0,255}$`, and none that
    /// changes how a program is found or loads its code.
    public static func canHold(_ key: String) -> Bool {
        guard let first = key.utf8.first, isLetter(first), key.utf8.count <= 256,
              key.utf8.allSatisfy({ isLetter($0) || isDigit($0) || $0 == UInt8(ascii: ".") || $0 == UInt8(ascii: "-") })
        else { return false }
        let upper = key.uppercased()
        return !reservedKeys.contains(upper) && !reservedKeyPrefixes.contains(where: upper.hasPrefix)
    }

    /// Whether `key` still fits beside `keys`. Two names that differ only in capitals are one variable.
    public static func canAdd(_ key: String, to keys: some Collection<String>) -> Bool {
        let upper = key.uppercased()
        return canHold(key) && keys.count < maxKeys && !keys.contains { $0.uppercased() == upper }
    }

    /// As many as one preview can hold together, from the start of `keys`.
    public static func selection(from keys: some Sequence<String>) -> [String] {
        var chosen: [String] = []
        for key in keys where canAdd(key, to: chosen) { chosen.append(key) }
        return chosen
    }

    /// `RESERVED_GRANT_NAMES` in `packages/backend/convex/lib/accessRequestSchema.ts`, which a preview shares
    /// with an access grant. In any case.
    static let reservedKeys: Set<String> = [
        "PATH", "PATHEXT", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TMP",
        "TEMP", "TZ", "PWD", "OLDPWD", "IFS", "CDPATH", "SHELLOPTS", "BASHOPTS", "ENV", "BASH_ENV", "PS4",
        "PROMPT_COMMAND", "COMSPEC", "SYSTEMROOT", "NODE_OPTIONS", "NODE_PATH", "BUN_OPTIONS", "PYTHONPATH",
        "PYTHONHOME", "PYTHONSTARTUP", "PERL5LIB", "PERL5OPT", "PERLLIB", "RUBYLIB", "RUBYOPT", "JAVA_TOOL_OPTIONS",
        "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS", "CLASSPATH", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_EXEC_PATH",
        "GIT_ASKPASS", "SSH_ASKPASS", "SSH_AUTH_SOCK", "__PROTO__", "CONSTRUCTOR", "PROTOTYPE",
    ]
    /// `RESERVED_GRANT_PREFIXES` of the same file.
    static let reservedKeyPrefixes = ["LD_", "DYLD_", "BASH_FUNC_", "RELIC_", "_RELIC_"]

    private static func isLowercase(_ byte: UInt8) -> Bool { (0x61...0x7A).contains(byte) }
    private static func isLetter(_ byte: UInt8) -> Bool {
        isLowercase(byte) || (0x41...0x5A).contains(byte) || byte == 0x5F
    }
    private static func isDigit(_ byte: UInt8) -> Bool { (0x30...0x39).contains(byte) }
}

/// Decodes `relic env list --json`, and the preview that `relic env create --json` prints.
enum PreviewDecoder {
    /// The server reads at most 110 rows and leaves out the expired ones.
    static let maxPreviews = 200

    private struct Raw: Decodable {
        let projectId: String
        let previews: [CLIDocument.Row<RawPreview>]
    }

    private struct RawPreview: Decodable {
        let name: String
        let sourceEnvironment: String
        let folder: String?
        let keys: [String]
        let expiresAt: String
        let createdAt: String
    }

    static func decode(_ data: Data, expecting projectID: String,
                       maxBytes: Int) throws(VaultListDecodingError) -> PreviewList {
        let raw = try CLIDocument.decode(Raw.self, from: data, maxBytes: maxBytes)
        guard RelicCLIClient.isSameText(raw.projectId, projectID) else { throw .invalidField("projectId") }
        guard raw.previews.count <= maxPreviews else { throw .tooManyItems }
        var seen = Set<String>()
        let found = raw.previews.compactMap { $0.value.flatMap(preview) }
        try CLIDocument.requireReadableRows(found.count, of: raw.previews.count)
        let previews = found.filter { seen.insert($0.name).inserted }
            .sorted { ListedName.isBefore(ListedName($0.name), ListedName($1.name)) }
        return PreviewList(previews: previews, omitted: raw.previews.count - found.count)
    }

    private static func preview(_ raw: RawPreview) -> Preview? {
        guard PreviewRules.isName(raw.name), raw.keys.count <= PreviewRules.maxKeys,
              let expiresAt = try? CLIDocument.date(raw.expiresAt), let createdAt = try? CLIDocument.date(raw.createdAt)
        else { return nil }
        return Preview(name: raw.name, source: CLIDocument.label(raw.sourceEnvironment),
                       folder: raw.folder.map(CLIDocument.label), keys: raw.keys.map { ListedName($0).display },
                       expiresAt: expiresAt, createdAt: createdAt)
    }

    /// Throws unless the answer is about exactly this preview. The server names the environment and the folder in
    /// their short forms. Only the environment's is known here: it is the name in lowercase.
    static func requireCreated(_ draft: PreviewDraft, in data: Data, now: Date,
                               maxBytes: Int) throws(VaultListDecodingError) {
        let raw = try CLIDocument.decode(RawPreview.self, from: data, maxBytes: maxBytes)
        guard RelicCLIClient.isSameText(raw.name, draft.name) else { throw .invalidField("name") }
        guard RelicCLIClient.isSameText(raw.sourceEnvironment, draft.place.environment.lowercased())
        else { throw .invalidField("sourceEnvironment") }
        guard (raw.folder == nil) == (draft.place.folder == nil) else { throw .invalidField("folder") }
        guard raw.keys.count == draft.keys.count,
              Set(raw.keys.map { Array($0.utf8) }) == Set(draft.keys.map { Array($0.utf8) })
        else { throw .invalidField("keys") }
        guard try CLIDocument.date(raw.expiresAt) > now else { throw .invalidField("expiresAt") }
    }
}

// MARK: Commands

/// The commands of previews. None reads a value or hands one out. Running with a preview is for a terminal.
extension RelicCLIClient {
    public func previews(ofProject id: String) async throws -> PreviewList {
        let maxBytes = limits.peopleOutputLimit
        let result = try await execute(arguments: ProjectArguments.previews(projectID: id), input: nil,
                                       timeout: limits.timeout(requests: 1), outputLimit: maxBytes)
        guard result.status == 0 else { throw Self.failure(of: result) }
        guard let list = try? PreviewDecoder.decode(result.stdout, expecting: id, maxBytes: maxBytes)
        else { throw VaultError.invalidOutput }
        return list
    }

    public func createPreview(_ draft: PreviewDraft) async throws {
        let arguments = try ProjectArguments.createPreview(draft)
        let result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 1),
                              outputLimit: limits.changeOutputLimit)
        }
        try requireChange(result, formCodes: ["invalid_option"], naming: Self.previewRefusal)
        guard (try? PreviewDecoder.requireCreated(draft, in: result.stdout, now: Date(),
                                                  maxBytes: limits.changeOutputLimit)) != nil
        else { throw VaultError.outcomeUnknown }
    }

    public func deletePreview(named name: String, inProject id: String) async throws {
        struct Answer: Decodable {
            let projectId: String
            let name: String
            let deleted: Bool
        }
        let arguments = try ProjectArguments.deletePreview(named: name, projectID: id)
        let result = try await started {
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 1),
                              outputLimit: limits.changeOutputLimit)
        }
        try requireChange(result, formCodes: ["invalid_option"]) { error in
            error.code == "failed" && error.message == "Preview \"\(name)\" not found."
                ? .notFound(.preview, detail: nil) : nil
        }
        guard let answer = try? CLIDocument.decode(Answer.self, from: result.stdout,
                                                   maxBytes: limits.changeOutputLimit),
              Self.isSameText(answer.projectId, id), Self.isSameText(answer.name, name), answer.deleted
        else { throw VaultError.outcomeUnknown }
    }

    /// What only the server knows about the form. Its sentence says what to change, also when it is about an
    /// environment, a folder or a secret that is gone.
    static func previewRefusal(_ error: ErrorBody) -> VaultError? {
        let isAboutTheForm = switch error.code {
        case "environment_not_found", "folder_not_found", "secret_not_found": true
        case "failed":
            ["An environment named ", "A preview named ", "Protected environments can't be used "]
                .contains(where: error.message.hasPrefix)
        default: false
        }
        guard isAboutTheForm, let sentence = OutputSanitizer.summary(Data(error.message.utf8)) else { return nil }
        return .invalidInput(sentence)
    }
}
