import Foundation

/// What to change in a vault item. Everything that isn't named here stays as it is, and the app never
/// knows what it is.
public struct VaultItemChange: Sendable {
    /// Nil leaves it as it is.
    public var name: String?
    /// Only the fields that were typed again.
    public var fields: [String: SecretValue]
    /// The fields that the item has no longer. Clearing a field in a form doesn't mean this.
    public var removed: Set<String>
    /// Known once the change was validated.
    private var kind: CredentialKind?

    public init(name: String? = nil, fields: [String: SecretValue] = [:], removed: Set<String> = []) {
        self.name = name
        self.fields = fields
        self.removed = removed
    }

    public var isEmpty: Bool { name == nil && fields.isEmpty && removed.isEmpty }

    /// Returns a normalized copy, or throws `.invalidInput`. `kind` is nil for a kind that the app doesn't
    /// know. Only the name of such an item can change here. `present` has the names of the item's fields,
    /// or is nil when they aren't loaded: the CLI then finds out what the change leaves.
    public func validated(for kind: CredentialKind?,
                          having present: [String]? = nil) throws(VaultError) -> VaultItemChange {
        guard !isEmpty else { throw .invalidInput("Nothing was changed.") }
        var copy = VaultItemChange()
        copy.kind = kind
        if let name { copy.name = try NewCredential.validName(name) }
        guard let kind else {
            guard fields.isEmpty, removed.isEmpty else { throw .invalidInput("This field can’t be saved here.") }
            return copy
        }
        for name in fields.keys.sorted() {
            guard let text = try kind.validated(fields[name]?.reveal() ?? "", for: name) else { continue }
            copy.fields[name] = SecretValue(text)
        }
        for name in removed.sorted() {
            guard let field = kind.field(name) else { throw .invalidInput("This field can’t be saved here.") }
            guard !field.isRequired else { throw .invalidInput("\(field.capitalizedNoun) can’t be removed.") }
            guard copy.fields[name] == nil else {
                throw .invalidInput("\(field.capitalizedNoun) can’t be changed and removed at the same time.")
            }
            copy.removed.insert(name)
        }
        guard !copy.isEmpty else { throw .invalidInput("Nothing was changed.") }
        if let present, let sentence = kind.needsOneOfSentence {
            let left = Set(present).union(copy.fields.keys).subtracting(copy.removed)
            guard kind.hasOneOfNeeded(in: left) else { throw .invalidInput(sentence) }
        }
        // The fields that stay count too, and only the CLI knows how long they are.
        try NewCredential.requireRoom(for: copy.fields.values.map { $0.reveal() })
        return copy
    }

    /// What must never appear in anything shown back: every value, except of a field that the kind says
    /// isn't a secret.
    var secretValues: [String] {
        fields.filter { kind?.field($0.key)?.isSecret ?? true }.map { $0.value.reveal() }
    }

    /// The document for `relic vault update --stdin --merge`. A removed field is null in it.
    func stdinPayload() throws(VaultError) -> Data {
        struct Document: Encodable {
            let name: String?
            let fields: [String: String?]?
        }
        var texts: [String: String?] = fields.mapValues { $0.reveal() }
        for name in removed { texts.updateValue(nil, forKey: name) }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let document = Document(name: name, fields: texts.isEmpty ? nil : texts)
        guard let data = try? encoder.encode(document) else { throw .invalidInput("The change couldn't be encoded.") }
        guard data.count <= NewCredential.maxPayloadBytes else { throw .invalidInput("The change is too large.") }
        return data
    }
}

/// A new way for one field of a vault item into a person's own development runs.
public struct NewVaultLink: Equatable, Sendable {
    public var field: String
    /// The environment variable, under `SecretKeyRule`.
    public var variable: String
    public var projectID: Project.ID
    /// The exact name, one that `VaultLink.accepts(environmentNamed:)` takes.
    public var environment: String
    public var folder: String?
    /// The person agreed that the vault's value stands in for the project's secret of this name.
    public var replacesExisting: Bool

    public init(field: String, variable: String, projectID: Project.ID, environment: String, folder: String? = nil,
                replacesExisting: Bool = false) {
        self.field = field
        self.variable = variable
        self.projectID = projectID
        self.environment = environment
        self.folder = folder
        self.replacesExisting = replacesExisting
    }

    /// As a sentence names it.
    var place: String {
        ([environment] + (folder.map { [$0] } ?? [])).map { ListedName($0).display }.joined(separator: "/")
    }
}
