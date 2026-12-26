import Foundation

/// What to change in a vault item. Everything that isn't named here stays as it is, and the app never
/// knows what it is.
public struct VaultItemChange: Sendable {
    /// Nil leaves it as it is.
    public var name: String?
    /// Only the fields that were typed again.
    public var fields: [String: SecretValue]

    public init(name: String? = nil, fields: [String: SecretValue] = [:]) {
        self.name = name
        self.fields = fields
    }

    public var isEmpty: Bool { name == nil && fields.isEmpty }

    /// Returns a normalized copy, or throws `.invalidInput`. `kind` is nil for a kind that the app can't
    /// create. Only the name of such an item can change here.
    public func validated(for kind: CredentialKind?) throws(VaultError) -> VaultItemChange {
        guard !isEmpty else { throw .invalidInput("Nothing was changed.") }
        var copy = VaultItemChange()
        if let name { copy.name = try NewCredential.validName(name) }
        for (field, value) in fields {
            copy.fields[field] = SecretValue(try Self.validated(value.reveal(), for: field, of: kind))
        }
        return copy
    }

    private static func validated(_ text: String, for field: String,
                                  of kind: CredentialKind?) throws(VaultError) -> String {
        switch (kind, field) {
        case (.api, "value"), (.secret, "value"): return try NewCredential.validField(text, label: "Value")
        case (.login, "username"): return try NewCredential.validUsername(text)
        case (.login, "password"): return try NewCredential.validField(text, label: "Password")
        case (.login, "url"):
            guard let url = try NewCredential.validURL(text) else {
                throw .invalidInput("A website can be changed here, but not removed.")
            }
            return url
        default: throw .invalidInput("This field can’t be changed here.")
        }
    }

    /// What must never appear in anything shown back. A username and a website aren't secrets.
    var secretValues: [String] {
        fields.filter { !["username", "url"].contains($0.key) }.map { $0.value.reveal() }
    }

    /// The document for `relic vault update --stdin --merge`.
    func stdinPayload() throws(VaultError) -> Data {
        struct Document: Encodable {
            let name: String?
            let fields: [String: String]?
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let document = Document(name: name, fields: fields.isEmpty ? nil : fields.mapValues { $0.reveal() })
        guard let data = try? encoder.encode(document) else { throw .invalidInput("The change couldn't be encoded.") }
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
