import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Project documents")
struct ProjectDecoderTests {
    private let production = ProjectFixtures.environment
    private let secret = ProjectFixtures.secret

    private func rows(_ row: String, _ count: Int) -> String {
        Array(repeating: row, count: count).joined(separator: ",")
    }

    private func secretsDocument(_ rows: String) -> Data {
        Data(#"{"projectId":"prj_1","environment":"production","folder":null,"folders":[],"secrets":[\#(rows)]}"#.utf8)
    }

    private func decodeHistory(_ data: Data, maxBytes: Int = 1_000_000) throws -> SecretHistory {
        try SecretHistoryDecoder.decode(data, expecting: secret, maxBytes: maxBytes)
    }

    // MARK: Names

    @Test func namesKeepTheExactTextBesideTheDisplayedOne() {
        let plain = ListedName("Web app")
        #expect(plain.exact == "Web app" && plain.display == "Web app" && plain.isAddressable)
        let spoofed = ListedName("prod\u{202E}ved")
        #expect(spoofed.exact == "prod\u{202E}ved")
        #expect(spoofed.display == "prod ved")
        #expect(spoofed.isAddressable)
        #expect(ListedName("a\nb").display == "a b")
        // Of zero-width characters alone nothing can be seen. Between others they stay.
        #expect(ListedName("\u{200B}\u{2060}\u{FEFF}").display == "Untitled")
        #expect(ListedName(" \u{200B} ").display == "Untitled")
        #expect(ListedName("a\u{200D}b").display == "a\u{200D}b")
        #expect(CLIDocument.visibleLabel("\u{2060}") == nil)
        #expect(CLIDocument.visibleLabel("a\u{2060}") == "a\u{2060}")
        #expect(!ListedName("a\nb").isAddressable)
        #expect(!ListedName("a\0b").isAddressable)
        #expect(!ListedName("").isAddressable)
        #expect(ListedName(String(repeating: "n", count: 1_024)).isAddressable)
        let long = ListedName(String(repeating: "n", count: 5_000))
        #expect(!long.isAddressable)
        #expect(long.display.count == 1_024)
    }

    // MARK: Projects

    @Test func decodesProjectsOfTheInstalledCLI() throws {
        let tree = try ProjectTreeDecoder.decode(ProjectFixtures.projectsJSON)
        #expect(tree.omitted == 0)
        #expect(tree.projects == [
            Project(id: "prj_1", name: ListedName("Shop"), environments: [
                ProjectEnvironment(id: "env_1", name: ListedName("production"), color: "red",
                                   folders: [ProjectFolder(id: "fld_1", name: ListedName("Web app"))]),
                ProjectEnvironment(id: "env_2", name: ListedName("dev")),
            ]),
            Project(id: "prj_2", name: ListedName("Site"), isShared: true, isArchived: true, canEdit: false,
                    organization: ProjectOrganization(id: "org_1", name: "Acme")),
        ])
    }

    @Test func decodesTheNewProjectFields() throws {
        let project = try #require(try ProjectTreeDecoder.decode(ProjectFixtures.detailedProjectJSON).projects.first)
        #expect(project.canManage == true)
        #expect(project.isRestricted == false)
        #expect(project.organizationAccess == .viewer)
        #expect(project.loadError == "Couldn't reach Relic (network error).")
        #expect(project.organization == ProjectOrganization(id: "org_1", name: nil))
        #expect(project.environments.map(\.isProtected) == [true, false])
        #expect(project.environments.map(\.rotateEveryDays) == [90, nil])
    }

    @Test func oddProjectRowsAreLeftOutAndCounted() throws {
        let data = Data("""
        [
          {"id":"bad id","name":"A","isShared":false,"isArchived":false,"organization":null,"canEdit":true,"environments":[]},
          {"id":"prj_1","name":7,"isShared":false,"isArchived":false,"organization":null,"canEdit":true,"environments":[]},
          {"id":"prj_2","name":"B","isShared":false,"isArchived":false,"organization":null,"canEdit":true,"environments":[
            {"id":"../env","name":"x","color":null,"folders":[]},
            {"id":"env_1","name":"","color":null,"rotateEveryDays":-1,"folders":[{"id":"fld_1"},{"id":"fld_2","name":"F"}]}]},
          {"id":"prj_2","name":"Twice","isShared":false,"isArchived":false,"organization":null,"canEdit":true,"environments":[]}
        ]
        """.utf8)
        let tree = try ProjectTreeDecoder.decode(data)
        #expect(tree.projects.map(\.name.display) == ["B"])
        #expect(tree.omitted == 4)
        let environment = try #require(tree.projects[0].environments.first)
        #expect(environment.name.display == "Untitled")
        #expect(!environment.name.isAddressable)
        #expect(environment.rotateEveryDays == nil)
        #expect(environment.folders.map(\.id) == ["fld_2"])
    }

    @Test func projectCapsAndShape() {
        let project = #"{"id":"p","name":"n","isShared":false,"isArchived":false,"organization":null,"canEdit":true,"environments":[]}"#
        #expect(throws: VaultListDecodingError.tooManyItems) {
            try ProjectTreeDecoder.decode(Data("[\(rows(project, 2_001))]".utf8))
        }
        let environment = #"{"id":"e","name":"n","color":null,"folders":[]}"#
        #expect(throws: VaultListDecodingError.tooManyItems) {
            let crowded = project.replacingOccurrences(of: "[]", with: "[\(rows(environment, 65))]")
            _ = try ProjectTreeDecoder.decode(Data("[\(crowded)]".utf8))
        }
        #expect(throws: VaultListDecodingError.tooManyItems) {
            let folders = environment.replacingOccurrences(of: "[]", with: "[\(rows(#"{"id":"f","name":"n"}"#, 1_025))]")
            _ = try ProjectTreeDecoder.decode(Data("[\(project.replacingOccurrences(of: "[]", with: "[\(folders)]"))]".utf8))
        }
        #expect(throws: VaultListDecodingError.tooLarge) {
            try ProjectTreeDecoder.decode(ProjectFixtures.projectsJSON, maxBytes: 10)
        }
        for text in [#"{"projects":[]}"#, "Your Projects", "", #"[{"name":"only"}]"#] {
            #expect(throws: VaultListDecodingError.malformed) { try ProjectTreeDecoder.decode(Data(text.utf8)) }
        }
    }

    @Test func blankLinesBeforeTheDocumentAreAccepted() throws {
        let blank = Data("\n\n\n".utf8)
        #expect(try ProjectTreeDecoder.decode(blank + ProjectFixtures.projectsJSON).projects.count == 2)
        #expect(try SecretListDecoder.decode(blank + ProjectFixtures.secretsJSON, expecting: production).secrets.count == 2)
        #expect(try RotationReportDecoder.decode(blank + ProjectFixtures.rotationJSON, expecting: "prj_1").environments.count == 2)
        #expect(try RevealedSecretDecoder.decode(blank + ProjectFixtures.valueJSON, expecting: secret).scope == .server)
        #expect(try decodeHistory(blank + ProjectFixtures.historyJSON).versions.count == 2)
        #expect(try ProjectTreeDecoder.decode(blank + Data("[]".utf8)).projects.isEmpty)
    }

    // MARK: Secrets

    @Test func decodesSecretsWithoutDetails() throws {
        let list = try SecretListDecoder.decode(ProjectFixtures.secretsJSON, expecting: production)
        #expect(list == SecretList(secrets: [
            ProjectSecret(key: ListedName("API_KEY"), scope: .server),
            ProjectSecret(key: ListedName("API_KEY"), folder: ListedName("Web app"), scope: .client),
        ]))
        #expect(Set(list.secrets.map(\.id)).count == 2)
    }

    @Test func decodesSecretDetails() throws {
        let list = try SecretListDecoder.decode(ProjectFixtures.detailedSecretsJSON, expecting: production)
        let details = try #require(list.secrets.first?.details)
        #expect(details.recordID == "sec_1")
        #expect(details.valueType == .number)
        #expect(abs(details.valueChangedAt.timeIntervalSince1970 - 1_767_323_045.678) < 0.001)
        #expect(details.updatedAt == Date(timeIntervalSince1970: 1_770_001_445))
        #expect(details.updatedBy == "ada@example.com")
        #expect(details.rotateEveryDays == 30)
        #expect(list.secrets[1].details?.updatedBy == nil)
        #expect(list.secrets[1].details?.rotateEveryDays == nil)
    }

    @Test func readsWhoChangedASecretLast() throws {
        let list = try SecretListDecoder.decode(ProjectFixtures.editorsJSON, expecting: production)
        #expect(list.secrets.map(\.details?.updatedBy) == ["user_1", "user_2"])
        #expect(list.secrets.map(\.details?.updatedByEmail) == ["sam@example.test", nil])
        // An older CLI doesn't print the key.
        let older = try SecretListDecoder.decode(ProjectFixtures.detailedSecretsJSON, expecting: production)
        #expect(older.secrets.allSatisfy { $0.details != nil && $0.details?.updatedByEmail == nil })
    }

    @Test(arguments: [
        (#""""#, nil), (#""  ""#, nil), (#""\u202e\u2066""#, nil), ("7", nil), ("[]", nil), ("{}", nil), ("true", nil),
        (#""a\u202eda@example.test""#, "a da@example.test"),
    ] as [(String, String?)])
    func anOddEmailCostsNothingElse(_ json: String, _ email: String?) throws {
        let data = ProjectFixtures.replacing(#""sam@example.test""#, with: json, in: ProjectFixtures.editorsJSON)
        let list = try SecretListDecoder.decode(data, expecting: production)
        #expect(list.omitted == 0)
        let details = try #require(list.secrets.first?.details)
        #expect(details.updatedByEmail == email)
        #expect(details.updatedBy == "user_1")
        #expect(details.rotateEveryDays == 30)
    }

    @Test func oddSecretRows() throws {
        let odd = try SecretListDecoder.decode(secretsDocument("""
        {"name":"GOOD","scope":"server","folder":null,"value":"never-read"},
        {"name":"NEW_SCOPE","scope":"edge","folder":null},
        {"name":"BAD_DETAILS","scope":"server","folder":null,"id":"sec_1","valueType":"date"},
        {"name":"has space\\n","scope":"server","folder":null},
        {"name":"GOOD","scope":"client","folder":null},
        {"name":1,"scope":"server","folder":null},
        {"name":"BAD_FOLDER","scope":"server","folder":[]},
        "text"
        """), expecting: production)
        #expect(odd.secrets.map(\.key.exact) == ["GOOD", "NEW_SCOPE", "BAD_DETAILS", "has space\n"])
        #expect(odd.secrets.map(\.scope) == [.server, nil, .server, .server])
        #expect(odd.secrets.allSatisfy { $0.details == nil })
        #expect(!odd.secrets[3].key.isAddressable)
        #expect(odd.omitted == 3)
        #expect(!String(reflecting: odd).contains("never-read"))
    }

    @Test func secretCapsAndShape() {
        let row = #"{"name":"K","scope":"server","folder":null}"#
        #expect(throws: VaultListDecodingError.tooManyItems) {
            try SecretListDecoder.decode(secretsDocument(rows(row, 4_097)), expecting: production)
        }
        #expect(throws: VaultListDecodingError.tooLarge) {
            try SecretListDecoder.decode(ProjectFixtures.secretsJSON, expecting: production, maxBytes: 10)
        }
        #expect(throws: VaultListDecodingError.malformed) {
            try SecretListDecoder.decode(secretsDocument(#"{"key":"K"}"#), expecting: production)
        }
        #expect(throws: VaultListDecodingError.malformed) {
            try SecretListDecoder.decode(Data(#"{"projectId":"prj_1","environment":"production","secrets":{}}"#.utf8), expecting: production)
        }
        #expect(throws: VaultListDecodingError.invalidField("environment")) {
            try SecretListDecoder.decode(ProjectFixtures.secretsJSON, expecting: EnvironmentAddress(projectID: "prj_1", environment: "dev"))
        }
        #expect(throws: VaultListDecodingError.invalidField("projectId")) {
            try SecretListDecoder.decode(ProjectFixtures.secretsJSON, expecting: EnvironmentAddress(projectID: "prj_2", environment: "production"))
        }
    }

    // MARK: Rotation

    @Test func decodesTheRotationReport() throws {
        let report = try RotationReportDecoder.decode(ProjectFixtures.rotationJSON, expecting: "prj_1")
        let overdue = try #require(report.environments["production"]?[SecretID(key: "API_KEY")])
        #expect(overdue.status == .overdue)
        #expect(overdue.ageDays == 58)
        #expect(overdue.rotateEveryDays == 30)
        #expect(overdue.policySource == .secret)
        #expect(overdue.dueAt != nil)
        let free = try #require(report.environments["dev"]?[SecretID(folder: "Web app", key: "API_KEY")])
        #expect(free.status == .noPolicy)
        #expect(free.dueAt == nil && free.rotateEveryDays == nil && free.policySource == nil)
        #expect(report.omitted == 0)
    }

    @Test(arguments: [
        ("\"overdue\"", "\"late\""), ("\"secret\"", "\"team\""), ("58", "-1"), ("58", "\"58\""), (": 30", ": 3651"),
        ("2026-02-01T03:04:05.678Z", "tomorrow"), ("2026-02-01T03:04:05.678Z", "2026-02-01T03:04:05+0100"),
    ])
    func oddRotationRowsAreLeftOut(_ old: String, _ new: String) throws {
        let data = ProjectFixtures.replacing(old, with: new, in: ProjectFixtures.rotationJSON)
        let report = try RotationReportDecoder.decode(data, expecting: "prj_1")
        #expect(report.omitted == 1)
        #expect(Array(report.environments.keys) == ["dev"])
    }

    @Test func rotationCapsAndShape() {
        #expect(throws: VaultListDecodingError.tooManyItems) {
            try RotationReportDecoder.decode(Data(#"{"projectId":"prj_1","secrets":[\#(rows("1", 40_001))]}"#.utf8), expecting: "prj_1")
        }
        #expect(throws: VaultListDecodingError.tooLarge) {
            try RotationReportDecoder.decode(ProjectFixtures.rotationJSON, expecting: "prj_1", maxBytes: 10)
        }
        #expect(throws: VaultListDecodingError.malformed) {
            try RotationReportDecoder.decode(Data("[]".utf8), expecting: "prj_1")
        }
        #expect(throws: VaultListDecodingError.invalidField("projectId")) {
            try RotationReportDecoder.decode(ProjectFixtures.rotationJSON, expecting: "prj_2")
        }
    }

    // MARK: Values

    @Test func decodesOneValue() throws {
        let revealed = try RevealedSecretDecoder.decode(ProjectFixtures.valueJSON, expecting: secret)
        #expect(revealed.value.reveal() == "synthetic \"value\"\n\u{1F511}")
        #expect(revealed.scope == .server)
        #expect(revealed.valueType == .string)
    }

    @Test func aValueMustBeOfTheSecretThatWasAskedFor() {
        for (address, field) in [
            (ProjectFixtures.folderSecret, "folder"),
            (SecretAddress(projectID: "prj_1", environment: "production", key: "OTHER"), "key"),
            (SecretAddress(projectID: "prj_1", environment: "dev", key: "API_KEY"), "environment"),
            (SecretAddress(projectID: "prj_2", environment: "production", key: "API_KEY"), "projectId"),
        ] {
            #expect(throws: VaultListDecodingError.invalidField(field)) {
                try RevealedSecretDecoder.decode(ProjectFixtures.valueJSON, expecting: address)
            }
        }
        #expect(throws: VaultListDecodingError.malformed) {
            let number = ProjectFixtures.replacing(#""synthetic \"value\"\n\ud83d\udd11""#, with: "1", in: ProjectFixtures.valueJSON)
            _ = try RevealedSecretDecoder.decode(number, expecting: secret)
        }
        #expect(throws: VaultListDecodingError.tooLarge) {
            try RevealedSecretDecoder.decode(ProjectFixtures.valueJSON, expecting: secret, maxBytes: 10)
        }
    }

    @Test func valuesPrintAsRedacted() {
        let value = SecretValue("synthetic-plaintext")
        let revealed = RevealedSecret(value: value, scope: .server)
        let ref = SecretRef(environmentID: "env_1", key: "K")
        let state = SecretRevealer.State.shown(.value(ref, revealed), until: Date(timeIntervalSince1970: 0))
        var texts = ["\(value)", String(reflecting: value), "\(revealed)", String(reflecting: state)]
        for item in [value, revealed, state, SecretRevealer.Content.version(1, of: ref, value)] as [Any] {
            var dumped = ""
            dump(item, to: &dumped)
            texts += [dumped, String(describing: item), String(describing: Mirror(reflecting: item).children.map(\.value))]
        }
        for text in texts {
            #expect(!text.contains("synthetic"))
        }
        #expect("\(value)" == "[redacted]")
        #expect(!(value as Any is any Encodable))
        #expect(value == SecretValue("synthetic-plaintext"))
        #expect(value != SecretValue("synthetic-plaintexT"))
    }

    // MARK: History

    @Test func decodesHistoryWithoutValues() throws {
        // Values are dropped when nobody asked for them, even if the CLI prints them.
        for data in [ProjectFixtures.historyJSON, ProjectFixtures.revealedHistoryJSON] {
            let history = try decodeHistory(data)
            #expect(history.retentionLimit == 10)
            #expect(!history.isDeleted)
            #expect(history.versions.prefix(2).map(\.version) == [2, 1])
            #expect(history.versions.prefix(2).map(\.isCurrent) == [true, false])
            #expect(history.versions.prefix(2).map(\.changeType) == [.current, .updated])
            #expect(history.versions[0].changedBy == "ada@example.com")
            var dumped = ""
            dump(history, to: &dumped)
            #expect(!dumped.contains("synthetic"))
        }
    }

    @Test func decodesTheValueOfOneVersion() throws {
        func value(_ version: Int, of address: SecretAddress = ProjectFixtures.secret) throws -> String? {
            try SecretHistoryDecoder.decodeValue(ofVersion: version, in: ProjectFixtures.revealedHistoryJSON, expecting: address)?.reveal()
        }
        #expect(try value(2) == "synthetic-new")
        #expect(try value(1) == "synthetic-old")
        #expect(try value(3) == nil)
        #expect(throws: VaultListDecodingError.invalidField("folder")) { try value(1, of: ProjectFixtures.folderSecret) }
        #expect(try SecretHistoryDecoder.decodeValue(ofVersion: 1, in: ProjectFixtures.historyJSON, expecting: secret) == nil)
    }

    @Test func oddHistoryRowsCapsAndShape() throws {
        for (old, new) in [("\"updated\"", "\"moved\""), ("\"version\": 1", "\"version\": 0"),
                           ("\"version\": 1", "\"version\": 1.5"), ("2026-01-02T03:04:05.678Z", "yesterday")] {
            let history = try decodeHistory(ProjectFixtures.replacing(old, with: new, in: ProjectFixtures.historyJSON))
            #expect(history.versions.map(\.version) == [2])
            #expect(history.omitted == 1)
        }
        #expect(throws: VaultListDecodingError.tooLarge) { try decodeHistory(ProjectFixtures.historyJSON, maxBytes: 10) }
        #expect(throws: VaultListDecodingError.invalidField("key")) {
            try decodeHistory(ProjectFixtures.replacing("API_KEY", with: "OTHER", in: ProjectFixtures.historyJSON))
        }
        #expect(throws: VaultListDecodingError.tooManyItems) {
            try decodeHistory(Data(#"{"key":"API_KEY","environment":"production","folder":null,"isDeleted":true,"retentionLimit":50,"versions":[\#(rows("1", 201))]}"#.utf8))
        }
        #expect(throws: VaultListDecodingError.malformed) { try decodeHistory(Data("\n".utf8)) }
    }
}
