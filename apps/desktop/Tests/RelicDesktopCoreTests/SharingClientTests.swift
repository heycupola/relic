import Foundation
import Testing
@testable import RelicDesktopCore

/// Documents as the CLI prints them, with synthetic IDs.
enum SharingFixtures {
    static let members = """
    {"projectId":"prj_1","members":[
      {"id":"shr_2","email":"noor@example.test","name":null,"role":"viewer","sharedAt":"2026-12-25T12:00:21.000Z"},
      {"id":"shr_1","email":"dana@example.test","name":"Dana","role":"editor","sharedAt":"2026-06-03T09:00:01.000Z"},
      {"id":"shr_3","email":"alice@example.test","name":"Alice","role":"admin","sharedAt":"2026-12-25T12:00:21.000Z"}]}
    """

    static let waiting = """
    {"organization":{"id":"org_1","name":"Acme"},"projects":[{"id":"prj_1","name":"Billing","members":[
      {"email":"bob@example.test","name":"Bob","canApprove":true},
      {"email":"carol@example.test","name":null,"canApprove":false}]}]}
    """

    static let rotations = """
    {"rotations":[{"projectId":"prj_1","projectName":"Billing","removedEmail":"frank@example.test","requestedAt":"2026-12-20T09:00:00.000Z"},
      {"projectId":"prj_2","projectName":"Shop","removedEmail":null,"requestedAt":"2026-12-20T09:00:00.000Z"}]}
    """

    static func row(_ id: String, status: String = "pending", kind: String = "protected_read", keys: String = #"["API_KEY"]"#,
                    allKeys: Bool = false, folder: String = "null", project: String = "prj_1", expiresAt: String = "null",
                    via: String = "null", requester: Bool = true) -> String {
        let person = #","requester":{"email":"bob@example.test","emailVerified":false,"id":"usr_1","name":"Bob"}"#
        return """
        {"allKeys":\(allKeys),"approvedBy":null,"createdAt":1798200023000,"endReason":null,"environment":"Production",
         "expiresAt":\(expiresAt),"fetchCount":2,"folder":\(folder),"id":"\(id)","keys":\(keys),"kind":"\(kind)",
         "pendingUntil":1798804823000,"projectId":"\(project)","reason":"Synthetic check","requestedDurationMs":3600000,
         "status":"\(status)","via":\(via)\(requester ? person : "")}
        """
    }

    static func list(incoming: [String] = [], outgoing: [String] = []) -> String {
        #"{"incoming":[\#(incoming.joined(separator: ","))],"outgoing":[\#(outgoing.joined(separator: ","))]}"#
    }

    static let accounts = """
    [{"id":"sac_1","name":"deploy","publicKey":"MII","tokenPrefix":"rsk_e4a7b822",
      "oidcIssuer":"https://token.actions.githubusercontent.com","oidcSubjectPattern":"repo:acme/shop:ref:refs/heads/main",
      "oidcAudience":"x","expiresAt":"2027-01-25T15:33:25.543Z","revokedAt":null,"lastUsedAt":null,"createdAt":"2026-12-25T12:00:01.000Z"},
     {"id":"sac_2","name":"build","publicKey":"MII","tokenPrefix":"rsk_04e5d7c5","oidcIssuer":null,"oidcSubjectPattern":null,
      "oidcAudience":null,"expiresAt":null,"revokedAt":null,"lastUsedAt":"2026-12-25T12:00:02.000Z","createdAt":"2026-12-25T12:00:02.000Z"},
     {"id":"sac_3","name":"old","publicKey":"MII","tokenPrefix":"rsk_1","oidcIssuer":null,"oidcSubjectPattern":null,
      "oidcAudience":null,"expiresAt":null,"revokedAt":"2026-12-25T12:00:02.000Z","lastUsedAt":null,"createdAt":"2026-12-25T12:00:02.000Z"}]
    """
}

/// A client whose CLI answers every command with one document.
func answering(_ json: String, status: Int32 = 0, support: SessionSupport = SessionSupport()) -> (RelicCLIClient, MockRunner) {
    let runner = MockRunner { _ in CommandResult(status: status, stdout: Data(json.utf8)) }
    return (RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: runner,
                           environment: { _ in ["PATH": "/usr/bin"] }, support: CLIOptionSupport(), sessionSupport: support), runner)
}

private func refusing(_ code: String, _ message: String, extra: String = "") -> RelicCLIClient {
    let document = String(decoding: ProjectFixtures.error(code, message, extra: extra), as: UTF8.self)
    return answering(document, status: 1).0
}

@Suite("Commands for people, access and service accounts")
struct SharingClientTests {
    typealias Call = @Sendable (RelicCLIClient) async throws -> Void

    private static let root = ProjectFixtures.secret
    private static let inFolder = ProjectFixtures.folderSecret
    private static let production = ProjectFixtures.environment
    private static let odd = #"-a="b"'c'@example.test"#

    static let argumentCases: [(call: Call, arguments: [String], timeout: TimeInterval)] = [
        ({ _ = try await $0.limits(forProject: nil) }, ["limits", "--json"], 135),
        ({ _ = try await $0.limits(forProject: "prj_1") }, ["limits", "--json", "--project=prj_1"], 135),
        ({ _ = try await $0.collaborators(ofProject: "prj_1") }, ["member", "list", "--json", "--project=prj_1"], 45),
        ({ _ = try await $0.waitingMembers(ofOrganization: "org_1") }, ["org", "waiting", "--json", "--org=org_1"], 75),
        ({ _ = try await $0.pendingRotations() }, ["org", "rotations", "--json"], 45),
        ({ try await $0.addCollaborator(" noor@example.test ", role: nil, toProject: "prj_1", priceConfirmed: false) },
         ["member", "add", "--json", "--project=prj_1", "--", "noor@example.test"], 195),
        ({ try await $0.addCollaborator(odd, role: .viewer, toProject: "prj_1", priceConfirmed: true) },
         ["member", "add", "--json", "--yes", "--role=viewer", "--project=prj_1", "--", odd], 195),
        ({ try await $0.setRole(.editor, ofCollaborator: "shr_1", inProject: "prj_1") },
         ["member", "role", "--json", "--project=prj_1", "--", "shr_1", "editor"], 75),
        ({ _ = try await $0.removeCollaborator("shr_1", fromProject: "prj_1") },
         ["member", "remove", "--json", "--yes", "--project=prj_1", "--", "shr_1"], 600),
        ({ try await $0.giveAccess(to: odd, inProject: "prj_1", ofOrganization: "org_1") },
         ["org", "approve", "--json", "--yes", "--org=org_1", "--project=prj_1", "--", odd], 135),
        ({ _ = try await $0.allowedEmails() }, ["member", "allowed", "--json"], 45),
        ({ _ = try await $0.allowEmail(" Noor@example.test ") }, ["member", "allow", "--json", "--", "Noor@example.test"], 45),
        ({ _ = try await $0.allowEmail(odd) }, ["member", "allow", "--json", "--", odd], 45),
        ({ try await $0.disallowEmail("--json@example.test") }, ["member", "disallow", "--json", "--", "--json@example.test"], 45),
        ({ try await $0.rotateKey(ofProject: "prj_1") }, ["org", "rotate", "--json", "--yes", "--", "prj_1"], 600),
        ({ _ = try await $0.accessList(ofProject: "prj_1") }, ["access", "list", "--json", "--project=prj_1"], 75),
        ({ try await $0.setProtection(true, of: production) },
         ["access", "protect", "--json", "--project=prj_1", "--environment=production"], 75),
        ({ try await $0.setProtection(false, of: EnvironmentAddress(projectID: "prj_1", environment: "--json=\"x\"")) },
         ["access", "unprotect", "--json", "--project=prj_1", "--environment=--json=\"x\""], 75),
        ({ _ = try await $0.requestAccess(to: root, allKeys: false, for: .h1, reason: " ") },
         ["access", "request", "--json", "--project=prj_1", "--environment=production", "--keys=API_KEY", "--duration=1h"], 75),
        ({ _ = try await $0.requestAccess(to: inFolder, allKeys: true, for: .h24, reason: "--yes=\"it's\"") },
         ["access", "request", "--json", "--project=prj_1", "--environment=production", "--folder=Web app", "--all",
          "--duration=24h", "--reason=--yes=\"it's\""], 75),
        ({ _ = try await $0.overrideProtection(of: root, allKeys: false, for: .m30, reason: "-x") },
         ["access", "override", "--json", "--project=prj_1", "--environment=production", "--keys=API_KEY",
          "--duration=30m", "--reason=-x"], 75),
        ({ try await $0.denyAccess("acc_1") }, ["access", "deny", "--json", "--", "acc_1"], 75),
        ({ try await $0.revokeAccess("acc_1") }, ["access", "revoke", "--json", "--", "acc_1"], 75),
        ({ _ = try await $0.serviceAccounts(ofProject: "prj_1") }, ["service-account", "list", "--json", "--project=prj_1"], 45),
        ({ _ = try await $0.createServiceAccount(NewServiceAccount(name: " -x=\"y\" ", expiresInDays: 90), inProject: "prj_1") },
         ["service-account", "create", "--json", "--name=-x=\"y\"", "--project=prj_1", "--expires-in=90"], 105),
        ({ _ = try await $0.createServiceAccount(
            NewServiceAccount(name: "ci", expiresInDays: nil, origin: .gitHub(repository: "acme/shop", branch: "main")), inProject: "prj_1") },
         ["service-account", "create", "--json", "--name=ci", "--project=prj_1", "--github=acme/shop", "--branch=main"], 105),
        ({ _ = try await $0.createServiceAccount(
            NewServiceAccount(name: "ci", expiresInDays: 1, origin: .gitLab(project: "a/b/c", branch: " ")), inProject: "prj_1") },
         ["service-account", "create", "--json", "--name=ci", "--project=prj_1", "--expires-in=1", "--gitlab=a/b/c"], 105),
        ({ try await $0.revokeServiceAccount("sac_1", inProject: "prj_1") },
         ["service-account", "revoke", "--json", "--project=prj_1", "--id=sac_1"], 75),
        ({ _ = try await $0.setSecret(root, to: SecretValue("1"), scope: nil, type: .number, replacing: true) },
         ["secrets", "set", "--json", "--project=prj_1", "--environment=production", "--type=number", "--", "API_KEY"], 195),
        ({ _ = try await $0.setSecret(root, to: SecretValue("1"), scope: nil, type: .string, replacing: true) },
         ["secrets", "set", "--json", "--project=prj_1", "--environment=production", "--", "API_KEY"], 195),
    ]

    @Test(arguments: argumentCases.indices)
    func argumentsAreExact(_ index: Int) async throws {
        let (call, arguments, timeout) = Self.argumentCases[index]
        let (client, runner) = answering("{}")
        // An empty document is never a success.
        await #expect(throws: VaultError.self) { try await call(client) }
        #expect(runner.requests.map(\.arguments) == [arguments])
        #expect(runner.requests.first?.timeout == timeout)
    }

    static let refusedInputs: [Call] = [
        { try await $0.addCollaborator("noor", role: nil, toProject: "prj_1", priceConfirmed: false) },
        { try await $0.addCollaborator("a@b\nc", role: nil, toProject: "prj_1", priceConfirmed: false) },
        { try await $0.addCollaborator(" ", role: nil, toProject: "prj_1", priceConfirmed: false) },
        { try await $0.addCollaborator("a@b", role: .admin, toProject: "prj_1", priceConfirmed: false) },
        { try await $0.giveAccess(to: "", inProject: "prj_1", ofOrganization: "org_1") },
        { _ = try await $0.allowEmail("noor") },
        { _ = try await $0.allowEmail(" ") },
        { try await $0.disallowEmail("a@b\nc") },
        { try await $0.setRole(.viewer, ofCollaborator: "", inProject: "prj_1") },
        { _ = try await $0.requestAccess(to: root, allKeys: false, for: .h1, reason: "a\nb") },
        { _ = try await $0.requestAccess(to: root, allKeys: false, for: .h1, reason: String(repeating: "x", count: 201)) },
        { _ = try await $0.requestAccess(to: SecretAddress(projectID: "prj_1", environment: "p", key: "A,B"), allKeys: false,
                                         for: .h1, reason: "") },
        { _ = try await $0.overrideProtection(of: root, allKeys: false, for: .h1, reason: " ") },
        { _ = try await $0.overrideProtection(of: root, allKeys: false, for: .h8, reason: "x") },
        { _ = try await $0.createServiceAccount(NewServiceAccount(name: "a\nb", expiresInDays: nil), inProject: "prj_1") },
        { _ = try await $0.createServiceAccount(NewServiceAccount(name: "a", expiresInDays: 366), inProject: "prj_1") },
        { _ = try await $0.createServiceAccount(
            NewServiceAccount(name: "a", expiresInDays: nil, origin: .gitHub(repository: "acme/*", branch: nil)), inProject: "prj_1") },
    ]

    @Test(arguments: refusedInputs.indices)
    func badInputRunsNothing(_ index: Int) async {
        let (client, runner) = answering("{}")
        do {
            try await Self.refusedInputs[index](client)
            Issue.record("did not throw")
        } catch {
            guard case .invalidInput = error as? VaultError else { Issue.record("threw \(error)"); return }
        }
        #expect(runner.requests.isEmpty)
    }

    // MARK: Answers

    static let confirmed: [(call: Call, answer: String, other: String)] = [
        ({ try await $0.addCollaborator("Noor@example.test", role: nil, toProject: "prj_1", priceConfirmed: false) },
         #"{"status":"added","projectId":"prj_1","email":"noor@example.test"}"#,
         #"{"status":"added","projectId":"prj_1","email":"other@example.test"}"#),
        ({ try await $0.setRole(.viewer, ofCollaborator: "shr_1", inProject: "prj_1") },
         #"{"status":"updated","projectId":"prj_1","member":{"id":"shr_1","email":"a@b","role":"viewer"}}"#,
         #"{"status":"updated","projectId":"prj_1","member":{"id":"shr_1","email":"a@b","role":"editor"}}"#),
        ({
            let rotated = try await $0.removeCollaborator("shr_1", fromProject: "prj_1")
            #expect(rotated)
        },
         #"{"status":"removed","projectId":"prj_1","member":{"id":"shr_1","email":"a@b"},"rotated":true}"#,
         #"{"status":"removed","projectId":"prj_1","member":{"id":"shr_1","email":"a@b"}}"#),
        ({ try await $0.giveAccess(to: "a@b", inProject: "prj_1", ofOrganization: "org_1") },
         #"{"status":"approved","projects":[{"id":"prj_1","name":"x","members":["a@b"]}]}"#,
         #"{"status":"approved","projects":[]}"#),
        ({
            let answer = try await $0.allowEmail(" Noor@Example.test ")
            #expect(answer == AllowedEmailAnswer(email: "noor@example.test", hasKeys: true))
        },
         #"{"status":"allowed","email":"noor@example.test","hasKeys":true}"#, #"{"status":"allowed","email":"noor@example.test"}"#),
        ({ _ = try await $0.allowEmail("jos\u{E9}@example.test") },
         #"{"status":"allowed","email":"jos\u00e9@example.test","hasKeys":false}"#,
         #"{"status":"allowed","email":"jose\u0301@example.test","hasKeys":false}"#),
        ({ _ = try await $0.allowEmail("a@b") },
         #"{"status":"allowed","email":"a@b","hasKeys":true}"#, #"{"status":"removed","email":"a@b","hasKeys":true}"#),
        ({ try await $0.disallowEmail("a@b") }, #"{"status":"removed","email":"a@b"}"#, #"{"status":"removed","email":"a@c"}"#),
        ({ try await $0.disallowEmail("a@b") }, #"{"status":"removed","email":"a@b"}"#, #"{"status":"allowed","email":"a@b"}"#),
        ({ try await $0.rotateKey(ofProject: "prj_1") },
         #"{"status":"rotated","project":{"id":"prj_1","name":"x"}}"#, #"{"status":"rotated","project":{"id":"prj_2","name":"x"}}"#),
        ({ try await $0.denyAccess("acc_1") }, #"{"id":"acc_1","status":"denied"}"#, #"{"id":"acc_1","status":"pending"}"#),
        ({ try await $0.revokeAccess("acc_1") }, #"{"id":"acc_1","status":"cancelled"}"#, #"{"id":"acc_2","status":"revoked"}"#),
        ({ try await $0.setProtection(false, of: production) },
         #"{"projectId":"prj_1","environment":"Production","isProtected":false}"#,
         #"{"projectId":"prj_1","environment":"Production","isProtected":true}"#),
        ({ try await $0.revokeServiceAccount("sac_1", inProject: "prj_1") },
         #"{"id":"sac_1","revoked":true}"#, #"{"id":"sac_1","revoked":false}"#),
        ({ _ = try await $0.requestAccess(to: root, allKeys: false, for: .h1, reason: "") },
         SharingFixtures.row("acc_1", requester: false), SharingFixtures.row("acc_1", keys: #"["OTHER"]"#, requester: false)),
        ({ _ = try await $0.overrideProtection(of: root, allKeys: true, for: .h1, reason: "x") },
         SharingFixtures.row("acc_1", status: "approved", keys: "[]", allKeys: true, expiresAt: "1798201838000",
                             via: #""break_glass""#, requester: false),
         SharingFixtures.row("acc_1", status: "approved", keys: "[]", allKeys: true, expiresAt: "1798201838000", requester: false)),
    ]

    @Test(arguments: confirmed.indices)
    func onlyAClearAnswerIsASuccess(_ index: Int) async throws {
        let (call, answer, other) = Self.confirmed[index]
        try await call(answering(answer).0)
        for unclear in [other, "", "[]", "{"] {
            await #expect(throws: VaultError.outcomeUnknown) { try await call(answering(unclear).0) }
        }
        let late = MockRunner { _ in throw CommandRunnerError.timedOut }
        await #expect(throws: VaultError.outcomeUnknown) {
            try await call(RelicCLIClient(trusted: Fixtures.executable, verify: { $0 }, runner: late, environment: { _ in [:] },
                                          support: CLIOptionSupport(), sessionSupport: SessionSupport()))
        }
    }

    @Test func aSentenceForASheetIsAboutTheForm() async {
        await #expect(throws: VaultError.invalidInput("Reason is too long")) {
            _ = try await refusing("failed", "Reason is too long")
                .requestAccess(to: Self.root, allKeys: false, for: .h1, reason: "")
        }
        await #expect(throws: VaultError.commandFailed(status: 1, detail: "That request is closed.")) {
            try await refusing("failed", "That request is closed.").denyAccess("acc_1")
        }
        await #expect(throws: VaultError.paymentConfirmationNeeded(price: "Adding a share costs $1/month.")) {
            try await refusing("invalid_option", "Adding a share costs $1/month. Re-run with --yes to confirm.",
                               extra: #","confirmation":"payment","confirmationMessage":"Adding a share costs $1/month.""#)
                .addCollaborator("a@b", role: nil, toProject: "prj_1", priceConfirmed: false)
        }
        await #expect(throws: VaultError.readOnly(detail: "Only the owner can do this.")) {
            try await refusing("permission_denied", "Only the owner can do this.").rotateKey(ofProject: "prj_1")
        }
    }

    /// The codes that came after CLI 0.17, and the sentences that CLI 0.17 has in their place.
    @Test func aSheetShowsWhatTheCLIFoundBeforeItAsked() async {
        let nobody = "User not found or hasn't set up their account yet."
        let inAlready = "This person already has access to this project."
        for (code, sentence) in [("user_not_found", nobody), ("already_member", inAlready), ("failed", nobody)] {
            await #expect(throws: VaultError.invalidInput(sentence)) {
                try await refusing(code, sentence).addCollaborator("a@b", role: nil, toProject: "prj_1", priceConfirmed: false)
            }
            await #expect(throws: VaultError.invalidInput(sentence)) {
                _ = try await refusing(code, sentence).reviewCollaborator("a@b", role: nil, inProject: "prj_1")
            }
        }
        // The CLI's sentence ends with the request's ID.
        let waiting = VaultError.invalidInput("You asked for this already. The request waits for an answer.")
        for (code, extra) in [("request_exists", #","requestId":"acc_9""#), ("failed", "")] {
            await #expect(throws: waiting) {
                _ = try await refusing(code, "An identical request is already pending (acc_9)", extra: extra)
                    .requestAccess(to: Self.root, allKeys: false, for: .h1, reason: "")
            }
        }
        let full = "Maximum 5 active service accounts per project"
        await #expect(throws: VaultError.invalidInput(full)) {
            _ = try await refusing("limit_reached", full, extra: #","limit":5"#)
                .createServiceAccount(NewServiceAccount(name: "ci", expiresInDays: nil), inProject: "prj_1")
        }
    }

    @Test func aRowThatIsGoneIsNamedByWhatItWas() async {
        let collaborator = VaultError.notFound(.collaborator, detail: nil)
        for (code, sentence) in [("item_not_found", #"Collaborator "shr_1" not found in this project."#),
                                 ("failed", #"Collaborator "shr_1" not found in this project."#),
                                 ("item_not_found", "Share not found")] {
            await #expect(throws: collaborator) {
                try await refusing(code, sentence).setRole(.editor, ofCollaborator: "shr_1", inProject: "prj_1")
            }
            await #expect(throws: collaborator) {
                _ = try await refusing(code, sentence).removeCollaborator("shr_1", fromProject: "prj_1")
            }
        }
        for (code, sentence) in [("item_not_found", #"Service account with id "sa_1" not found."#),
                                 ("failed", #"Service account with id "sa_1" not found."#),
                                 ("item_not_found", "Service account not found")] {
            await #expect(throws: VaultError.notFound(.serviceAccount, detail: nil)) {
                try await refusing(code, sentence).revokeServiceAccount("sa_1", inProject: "prj_1")
            }
        }
        #expect(collaborator.title == "Collaborator not found")
        #expect(collaborator.message == "The collaborator no longer exists. Reload to see what changed.")
        #expect(VaultError.notFound(.serviceAccount, detail: nil).title == "Service account not found")
        // Another project's refusal stays what it is.
        await #expect(throws: VaultError.notFound(.project, detail: "Project not found")) {
            try await refusing("project_not_found", "Project not found").setRole(.editor, ofCollaborator: "shr_1", inProject: "prj_1")
        }
    }

    @Test func aRefusedEmailIsSaidInTheSheet() async throws {
        for (code, sentence) in [("invalid_option", "This is your own email"), ("invalid_option", "Enter a valid email address."),
                                 ("limit_reached", "You can allow at most 100 emails. Remove one first.")] {
            await #expect(throws: VaultError.invalidInput(sentence)) {
                _ = try await refusing(code, sentence, extra: code == "limit_reached" ? #","limit":100"# : "").allowEmail("a@b")
            }
        }
        #expect(try await answering(#"{"status":"allowed","email":"a@b","hasKeys":false}"#).0.allowEmail("a@b").hasKeys == false)
        let gone = VaultError.notFound(.allowedEmail, detail: nil)
        await #expect(throws: gone) {
            try await refusing("item_not_found", "a@b is not in your list. Check `relic member allowed`.").disallowEmail("a@b")
        }
        #expect(gone.saysListsAreOld)
        #expect(gone.brief == "This email was already removed.")
        #expect(AllowedEmail.canBeSent(" a@b ") && !AllowedEmail.canBeSent("a") && !AllowedEmail.canBeSent(" "))
    }

    @Test func aCLIWithoutAllowedEmailsIsTooOld() async {
        let calls: [Call] = [{ _ = try await $0.allowedEmails() }, { _ = try await $0.allowEmail("a@b") }, { try await $0.disallowEmail("a@b") }]
        for call in calls {
            await #expect(throws: VaultError.unsupportedCLI) { try await call(refusing("invalid_option", "Unknown command: allowed")) }
        }
    }

    @Test func aRequestThatIsNoLongerOpenSaysSo() async {
        for (code, sentence) in [("request_not_found", "Access request not found"), ("failed", "Access request not found"),
                                 ("request_closed", "This request is already approved")] {
            let gone = VaultError.notFound(.request, detail: sentence)
            await #expect(throws: gone) { try await refusing(code, sentence).denyAccess("acc_1") }
            await #expect(throws: gone) { try await refusing(code, sentence).revokeAccess("acc_1") }
            await #expect(throws: gone) { _ = try await refusing(code, sentence).reviewAccess("acc_1", for: nil) }
            #expect(gone.title == "Request no longer open")
            #expect(gone.saysListsAreOld)
        }
        #expect(VaultError.notFound(.request, detail: nil).message == "The request is no longer open. Reload to see what changed.")
    }

    @Test func aRefusalInASheetKeepsItsLink() {
        let error = VaultError.invalidInput("Pro plan required to add collaborators. Upgrade at https://withrelic.com/dashboard?action=upgrade")
        #expect(error.dashboardLink?.absoluteString == "https://withrelic.com/dashboard?action=upgrade")
        #expect(error.brief == "Pro plan required to add collaborators.")
    }

    @Test func aTypeMustBeConfirmed() async throws {
        func answer(_ type: String) -> RelicCLIClient {
            answering(#"{"key":"API_KEY","projectId":"prj_1","environment":"production","folder":null,"status":"created"\#(type)}"#).0
        }
        func set(_ client: RelicCLIClient) async throws {
            _ = try await client.setSecret(Self.root, to: SecretValue("1"), scope: nil, type: .number, replacing: true)
        }
        try await set(answer(#","valueType":"number""#))
        await #expect(throws: VaultError.outcomeUnknown) { try await set(answer(#","valueType":"string""#)) }
        await #expect(throws: VaultError.outcomeUnknown) { try await set(answer("")) }
    }

    @Test func theTokenIsOnlyInItsValue() async throws {
        let token = "rsk_synthetic_0123456789"
        let answer = #"{"id":"sac_1","name":"ci","tokenPrefix":"rsk_syn","token":"\#(token)","expiresAt":null}"#
        let created = try await answering(answer).0.createServiceAccount(NewServiceAccount(name: " ci ", expiresInDays: nil), inProject: "prj_1")
        #expect(created.token.reveal() == token)
        #expect(!"\(created)".contains(token))
        #expect(!String(reflecting: created).contains(token))
        // A document that names another account isn't trusted, and its text isn't repeated.
        do {
            _ = try await answering(answer).0.createServiceAccount(NewServiceAccount(name: "other", expiresInDays: nil), inProject: "prj_1")
            Issue.record("did not throw")
        } catch {
            #expect(error as? VaultError == .outcomeUnknown)
            #expect(!"\(error)".contains(token))
        }
    }

    // MARK: Documents

    @Test func readsPeople() async throws {
        let list = try await answering(SharingFixtures.members).0.collaborators(ofProject: "prj_1")
        #expect(list.collaborators.map(\.id) == ["shr_3", "shr_1", "shr_2"])
        #expect(list.collaborators.map(\.role) == [.admin, .editor, .viewer])
        #expect(list.collaborators.last?.name == nil)
        #expect(list.omitted == 0)
        let odd = SharingFixtures.members
            .replacingOccurrences(of: #""role":"viewer""#, with: #""role":"owner""#)
            .replacingOccurrences(of: #""name":"Dana""#, with: #""name":7"#)
        let partial = try await answering(odd).0.collaborators(ofProject: "prj_1")
        #expect(partial.omitted == 1)
        #expect(partial.collaborators.first { $0.id == "shr_1" }?.name == nil)
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answering(SharingFixtures.members).0.collaborators(ofProject: "prj_2")
        }
    }

    @Test func readsAllowedEmails() async throws {
        func row(_ email: String, _ day: String = "2026-12-25") -> String { #"{"email":"\#(email)","allowedAt":"\#(day)T12:00:00.000Z"}"# }
        func list(_ rows: String...) -> String { #"{"allowed":[\#(rows.joined(separator: ","))]}"# }
        // In the CLI's order, and each once.
        let all = try await answering(list(row("noor@example.test"), row("alice@example.test", "2026-01-31"), row("noor@example.test"))).0.allowedEmails()
        #expect(all == AllowedEmailList(emails: [AllowedEmail(email: "noor@example.test", allowedAt: Date(timeIntervalSince1970: 1_798_200_000)),
                                                 AllowedEmail(email: "alice@example.test", allowedAt: Date(timeIntervalSince1970: 1_769_860_800))]))
        #expect(try await answering(list()).0.allowedEmails() == AllowedEmailList(emails: []))
        // One that isn't visible ASCII, or that the app couldn't send back, is counted and not shown.
        let odd = [row(#"bo\u200bb@example.test"#), row(#"jos\u00e9@example.test"#), row(#"jose\u0301@example.test"#),
                   row(#"\u212aelvin@example.test"#), row("a b@example.test"), row(#"a\u007f@example.test"#),
                   row(#"b\u202eob@example.test"#), row(#"a\n@example.test"#), row(" a@b"), row("nobody"), row("a@b", "yesterday"),
                   #"{"email":"a@b"}"#, #"{"email":7,"allowedAt":"2026-12-25T12:00:00.000Z"}"#, "7"]
        let partial = try await answering(#"{"allowed":[\#((odd + [row("dana@example.test")]).joined(separator: ","))]}"#).0.allowedEmails()
        #expect(partial.emails.map(\.email) == ["dana@example.test"])
        #expect(partial.omitted == odd.count)
        let tooMany = #"{"allowed":[\#((0...AllowedEmailDecoder.maxEmails).map { row("a\($0)@example.test") }.joined(separator: ","))]}"#
        let tooLarge = list(row("a@b")) + String(repeating: " ", count: 1024 * 1024)
        for wrong in ["", "[]", "{}", #"{"allowed":{}}"#, #"{"allowed":null}"#, #"{"allowed":[7]}"#, tooMany, tooLarge] {
            await #expect(throws: VaultError.invalidOutput) { _ = try await answering(wrong).0.allowedEmails() }
        }
    }

    @Test func readsWhoWaitsAndWhatHasToBeRotated() async throws {
        let waiting = try await answering(SharingFixtures.waiting).0.waitingMembers(ofOrganization: "org_1")
        #expect(waiting == [WaitingMember(projectID: "prj_1", email: "bob@example.test", name: "Bob", canApprove: true),
                            WaitingMember(projectID: "prj_1", email: "carol@example.test", canApprove: false)])
        // An email that would look like another one on screen gives nobody a key.
        let disguised = SharingFixtures.waiting.replacingOccurrences(of: "bob@", with: #"b\u202eob@"#)
        #expect(try await answering(disguised).0.waitingMembers(ofOrganization: "org_1").map(\.email) == ["carol@example.test"])
        // Zero-width, soft hyphen, byte order mark, a filler that shows as nothing, a variation selector, spaces.
        for hidden in [#"\u200b"#, #"\u200d"#, #"\u00ad"#, #"\ufeff"#, #"\u3164"#, #"\ufe0f"#, " ", #"\u00a0"#, #"\u3000"#] {
            for email in ["bo\(hidden)b@", "\(hidden)bob@"] {
                let waiting = SharingFixtures.waiting.replacingOccurrences(of: "bob@", with: email)
                #expect(try await answering(waiting).0.waitingMembers(ofOrganization: "org_1").map(\.email) == ["carol@example.test"], "\(email)")
            }
        }
        // Other letters are fine, in either spelling.
        for email in ["jos\u{E9}@", "jose\u{301}@", "\u{4F8B}\u{3048}@", "\u{212A}elvin@"] {
            let waiting = SharingFixtures.waiting.replacingOccurrences(of: "bob@", with: email)
            #expect(try await answering(waiting).0.waitingMembers(ofOrganization: "org_1").first.map { Array($0.email.utf8) }
                == Array("\(email)example.test".utf8))
        }
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answering(SharingFixtures.waiting).0.waitingMembers(ofOrganization: "org_2")
        }
        let rotations = try await answering(SharingFixtures.rotations).0.pendingRotations()
        #expect(rotations.map(\.projectID) == ["prj_1", "prj_2"])
        #expect(rotations.map(\.removedEmail) == ["frank@example.test", nil])
    }

    @Test func readsLimits() async throws {
        let json = #"{"projects":{"used":1,"limit":5},"shares":{"used":0,"included":3},"gracePeriodDaysRemaining":4}"#
        #expect(try await answering(json).0.limits(forProject: "prj_1")
            == PlanLimits(projects: .init(used: 1, limit: 5), shares: .init(used: 0, limit: 3), graceDaysRemaining: 4))
        let account = #"{"projects":{"used":1,"limit":5},"shares":null,"gracePeriodDaysRemaining":null}"#
        #expect(try await answering(account).0.limits(forProject: nil) == PlanLimits(projects: .init(used: 1, limit: 5)))
        // After CLI 0.17. Null without a project, for a viewer and from an older server.
        let counted = #"{"projects":{"used":1,"limit":5},"shares":null,"serviceAccounts":{"used":2,"limit":5},"gracePeriodDaysRemaining":null}"#
        #expect(try await answering(counted).0.limits(forProject: "prj_1")
            == PlanLimits(projects: .init(used: 1, limit: 5), serviceAccounts: .init(used: 2, limit: 5)))
        let uncounted = counted.replacingOccurrences(of: #"{"used":2,"limit":5}"#, with: "null")
        #expect(try await answering(uncounted).0.limits(forProject: nil) == PlanLimits(projects: .init(used: 1, limit: 5)))
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answering(counted.replacingOccurrences(of: #""used":2"#, with: #""used":-1"#)).0.limits(forProject: "prj_1")
        }
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answering(#"{"projects":{"used":1.5,"limit":5}}"#).0.limits(forProject: nil)
        }
    }

    @Test func readsAccessAndKeepsOwnRowsOnce() async throws {
        typealias F = SharingFixtures
        let json = F.list(
            incoming: [F.row("acc_1"), F.row("acc_2", kind: "secrets"),
                       F.row("acc_3", status: "approved", keys: "[]", allKeys: true, folder: #""Web app""#, expiresAt: "1798203600000"),
                       F.row("acc_4", status: "denied"), F.row("acc_5", keys: "[]"), F.row("acc_6", project: "prj_2")],
            outgoing: [F.row("acc_1", requester: false),
                       F.row("acc_7", status: "approved", expiresAt: "1798203600000", via: #""break_glass""#, requester: false)])
        let list = try await answering(json).0.accessList(ofProject: "prj_1")
        #expect(list.requests.map(\.id) == ["acc_1", "acc_2", "acc_3", "acc_7"])
        #expect(list.omitted == 2)
        #expect(list.requests.map(\.isMine) == [true, false, false, true])
        #expect(list.requests.map(\.isFromMember) == [true, false, true, true])
        #expect(list.requests.map(\.isGranted) == [false, false, true, true])
        #expect(list.requests.map(\.isOverride) == [false, false, false, true])
        let stranger = list.requests[1]
        #expect(stranger.requester == .init(email: "bob@example.test", name: "Bob", isEmailVerified: false))
        #expect(stranger.keys == ["API_KEY"])
        #expect(stranger.requestedDuration == 3600)
        #expect(stranger.readCount == 2)
        #expect(stranger.endsAt == Date(timeIntervalSince1970: 1_798_804_823))
        #expect(list.requests[2].endsAt == Date(timeIntervalSince1970: 1_798_203_600))
        #expect(list.requests[2].folder == "Web app")
        #expect(list.requests[0].requester == nil)
        await #expect(throws: VaultError.invalidOutput) {
            _ = try await answering(#"{"incoming":[]}"#).0.accessList(ofProject: "prj_1")
        }
    }

    @Test func readsOwnRowsOfCLI0161WhichHaveNoCreationTime() async throws {
        let row = """
        {"id":"acc_1","status":"approved","projectId":"prj_1","environment":"Production","folder":null,"keys":["API_KEY"],
         "kind":"protected_read","allKeys":false,"approvedBy":"usr_2","via":"approval","requestedDurationMs":3600000,
         "pendingUntil":1798804823000,"expiresAt":1798203600000,"recipientKeyFingerprint":"1e14"}
        """
        let list = try await answering(SharingFixtures.list(outgoing: [row])).0.accessList(ofProject: "prj_1")
        #expect(list.omitted == 0)
        #expect(list.requests.map(\.id) == ["acc_1"])
        #expect(list.requests[0].createdAt == nil)
        #expect(list.requests[0].isGranted)
        #expect(list.requests[0].isMine)
        #expect(list.requests[0].endsAt == Date(timeIntervalSince1970: 1_798_203_600))
    }

    @Test func readsServiceAccountsWithoutTheRevokedOnes() async throws {
        let list = try await answering(SharingFixtures.accounts).0.serviceAccounts(ofProject: "prj_1")
        #expect(list.accounts.map(\.id) == ["sac_2", "sac_1"])
        #expect(list.omitted == 0)
        #expect(list.accounts[1].trust == .gitHub(repository: "acme/shop", branch: "main"))
        #expect(list.accounts[0].trust == nil)
        #expect(list.accounts[0].expiresAt == nil)
        // Without the key nobody knows whether it was revoked.
        let missing = SharingFixtures.accounts.replacingOccurrences(of: #""revokedAt":null,"lastUsedAt":null"#, with: #""lastUsedAt":null"#)
        #expect(try await answering(missing).0.serviceAccounts(ofProject: "prj_1").omitted == 1)
        #expect(ServiceAccountTrust(issuer: "https://gitlab.com", subject: "project_path:a/b:*") == .gitLab(project: "a/b", branch: nil))
        #expect(ServiceAccountTrust(issuer: "https://gitlab.com", subject: "x") == .other(issuer: "https://gitlab.com", subject: "x"))
    }
}
