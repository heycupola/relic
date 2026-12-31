import Foundation
import Testing
@testable import RelicDesktopCore

@Suite("Lines for a .env file")
struct EnvLineTests {
    /// Pairs of a value and what `formatEnvValue` of `packages/tui/utils/bulkImport.ts` returned for it.
    /// Made by a script that imports the function, calls it for every value and prints the pairs with
    /// `JSON.stringify`, everything outside of ASCII escaped, run with `bun` 1.x. To make new ones:
    /// `bun -e 'import { formatEnvValue } from "./packages/tui/utils/bulkImport.ts"; console.log(JSON.stringify(formatEnvValue("a b")))'`
    private static let vectors = #"""
    [
      ["", ""],
      ["plain", "plain"],
      ["a=b", "a=b"],
      ["$HOME/`x`", "$HOME/`x`"],
      ["two words", "\"two words\""],
      [" lead", "\" lead\""],
      ["trail ", "\"trail \""],
      ["tab\there", "\"tab\there\""],
      ["vt\u000bff\f", "\"vt\u000bff\f\""],
      ["with#hash", "\"with#hash\""],
      ["it's", "\"it's\""],
      ["say \"hi\"", "\"say \\\"hi\\\"\""],
      ["both \"and' ", "\"both \\\"and' \""],
      ["back\\slash", "back\\slash"],
      ["back\\ slash", "\"back\\\\ slash\""],
      ["C:\\new\\", "C:\\new\\"],
      ["line one\nline two", "'line one\nline two'"],
      ["trailing\n", "'trailing\n'"],
      ["\n", "'\n'"],
      ["don't\nbreak", "\"don't\\nbreak\""],
      ["quote\"\nin lines", "'quote\"\nin lines'"],
      ["{\n  \"a\": 1\n}", "'{\n  \"a\": 1\n}'"],
      ["cr\rhere", "\"cr\\rhere\""],
      ["crlf\r\nline", "\"crlf\\r\\nline\""],
      ["crlf\r\n", "\"crlf\\r\\n\""],
      ["it's\r\n\"x\\n\"", "\"it's\\r\\n\\\"x\\\\n\\\"\""],
      ["back\\\nslash", "'back\\\nslash'"],
      ["\u015fifre", "\u015fifre"],
      ["\u015fifre \u2713 \ud83d\udd11", "\"\u015fifre \u2713 \ud83d\udd11\""],
      ["\ud83d\udd11", "\ud83d\udd11"],
      ["\u00e9", "\u00e9"],
      ["nbsp\u00a0x", "\"nbsp\u00a0x\""],
      ["ideographic\u3000x", "\"ideographic\u3000x\""],
      ["line\u2028sep", "\"line\u2028sep\""],
      ["bom\ufeffx", "\"bom\ufeffx\""],
      ["nel\u0085x", "nel\u0085x"],
      ["zwsp\u200bx", "zwsp\u200bx"],
      ["mongolian\u180ex", "mongolian\u180ex"],
      ["ogham\u1680x", "\"ogham\u1680x\""],
      ["narrow\u202fx", "\"narrow\u202fx\""]
    ]
    """#

    @Test func matchesTheTUI() throws {
        let pairs = try JSONDecoder().decode([[String]].self, from: Data(Self.vectors.utf8))
        #expect(pairs.count == 40)
        for pair in pairs {
            // Compared as bytes, because Swift takes "e\u{301}" and "\u{E9}" for equal.
            #expect(Array(EnvLine.format(key: "KEY", value: pair[0]).utf8) == Array("KEY=\(pair[1])".utf8), "\(pair)")
        }
    }
}

@Suite("Layout of projects and secrets")
struct LayoutTests {
    private func project(_ id: String, _ name: String = "P", shared: Bool = false, archived: Bool = false, edit: Bool = true,
                         organization: ProjectOrganization? = nil, manage: Bool? = nil, restricted: Bool? = nil) -> Project {
        Project(id: id, name: ListedName(name), isShared: shared, isArchived: archived, canEdit: edit,
                organization: organization, canManage: manage, isRestricted: restricted)
    }

    private let acme = ProjectOrganization(id: "org_1", name: "Acme")

    // MARK: Permissions

    private func allowed(_ project: Project) -> Set<String> {
        let permissions = project.permissions
        var names = Set<String>()
        for (name, value) in [("change", permissions.canChange), ("delete", permissions.canDelete),
                              ("read", permissions.canReadValues), ("rename", permissions.canRename),
                              ("archive", permissions.canArchive), ("unarchive", permissions.canUnarchive),
                              ("move", permissions.canMove), ("access", permissions.canSetOrganizationAccess)] where value {
            names.insert(name)
        }
        return names
    }

    @Test func permissionsFollowTheTables() {
        #expect(allowed(project("own")) == ["change", "delete", "read", "rename", "archive", "move"])
        #expect(allowed(project("own", restricted: true)) == ["delete", "read", "archive"])
        #expect(allowed(project("own", archived: true)) == ["unarchive"])
        #expect(allowed(project("own", archived: true, restricted: true)) == ["unarchive"])
        #expect(allowed(project("shared", shared: true)) == ["change", "delete", "read"])
        #expect(allowed(project("viewed", shared: true, edit: false)) == ["read"])
        #expect(allowed(project("shared", shared: true, archived: true)) == [])
        #expect(allowed(project("org", organization: acme, manage: true)) == ["change", "delete", "read", "rename", "archive", "access"])
        #expect(allowed(project("org", shared: true, organization: acme, manage: true)) == ["change", "delete", "read", "rename", "archive", "access"])
        #expect(allowed(project("org", edit: false, organization: acme, manage: false)) == ["read"])
        #expect(allowed(project("org", organization: acme, manage: true, restricted: true)) == ["delete", "read", "archive"])
    }

    @Test func theFirstReasonForReadOnlyCounts() {
        #expect(project("a").readOnlyReason == nil)
        #expect(project("a", archived: true, edit: false, restricted: true).readOnlyReason == .archived)
        #expect(project("a", restricted: true).readOnlyReason == .noPlan)
        #expect(project("a", shared: true, edit: false, restricted: true).readOnlyReason == .ownerHasNoPlan)
        #expect(project("a", shared: true, organization: acme, restricted: true).readOnlyReason == .organizationPlanEnded)
        #expect(project("a", shared: true, edit: false).readOnlyReason == .sharedWithYou)
        #expect(project("a", shared: true, edit: false, organization: acme).readOnlyReason == .viewer)
        #expect(project("a", edit: false, organization: acme).readOnlyReason == .viewer)
    }

    // MARK: Sidebar

    @Test func sectionsAreInOrder() {
        let zeta = ProjectOrganization(id: "org_2", name: "zeta")
        let sections = ProjectSidebar.sections(of: [
            project("a1", "Old", shared: true, archived: true, organization: acme), project("z", organization: zeta),
            project("s", shared: true), project("p10", "Shop 10"), project("p2", "shop 2"),
            project("n", organization: ProjectOrganization(id: "org_3", name: nil)),
            project("o", shared: true, organization: ProjectOrganization(id: "org_1", name: nil)), project("o2", "Q", organization: acme),
        ])
        #expect(sections.map(\.kind) == [.personal, .organization("org_1"), .organization("org_3"), .organization("org_2"), .shared, .archived])
        #expect(sections.map(\.organizationName) == [nil, "Acme", nil, "zeta", nil, nil])
        #expect(sections.map { $0.projects.map(\.id) } == [["p2", "p10"], ["o", "o2"], ["n"], ["z"], ["s"], ["a1"]])
    }

    @Test func projectsIsThereWhenNothingElseIs() {
        #expect(ProjectSidebar.sections(of: []).map(\.kind) == [.personal])
        #expect(ProjectSidebar.sections(of: [project("s", shared: true)]).map(\.kind) == [.shared])
        #expect(ProjectSidebar.sections(of: [project("s", archived: true)]).map(\.kind) == [.archived])
    }

    private func waiting(_ id: String, _ name: String = "Billing", in organization: String,
                         _ title: String?) -> WaitingProject {
        ProjectFixtures.waitingProject(id, name, organization: organization, title)
    }

    @Test func waitingProjectsAreInTheirOrganizationsSection() {
        let sections = ProjectSidebar.sections(of: [project("p"), project("o", organization: acme)], waiting: [
            waiting("w10", "Site 10", in: "org_1", "Acme"), waiting("w2b", "site 2", in: "org_1", "Acme"),
            waiting("w2a", "site 2", in: "org_1", "Acme"), waiting("b", in: "org_2", "Beta"),
        ])
        #expect(sections.map(\.kind) == [.personal, .organization("org_1"), .organization("org_2")])
        #expect(sections.map(\.organizationName) == [nil, "Acme", "Beta"])
        #expect(sections.map { $0.projects.map(\.id) } == [["p"], ["o"], []])
        #expect(sections.map { $0.waiting.map(\.id) } == [[], ["w2a", "w2b", "w10"], ["b"]])
    }

    @Test func organizationsWithOneNameAreOrderedByID() {
        let same = ProjectOrganization(id: "org_2", name: "Acme")
        let sections = ProjectSidebar.sections(of: [project("o", organization: same)], waiting: [
            waiting("c", in: "org_3", "Acme"), waiting("a", in: "org_1", "Acme"), waiting("n", in: "org_0", nil),
        ])
        #expect(sections.map(\.kind) == [.organization("org_1"), .organization("org_2"), .organization("org_3"),
                                         .organization("org_0")])
        // A project of the list can lack the name that a waiting one has.
        let unnamed = project("o", organization: ProjectOrganization(id: "org_1", name: nil))
        let named = ProjectSidebar.sections(of: [unnamed], waiting: [waiting("w", in: "org_1", "Acme")])
        #expect(named.map(\.organizationName) == ["Acme"])
    }

    @Test func projectsIsThereBesideNothingButWaitingProjects() {
        let sections = ProjectSidebar.sections(of: [], waiting: [waiting("w", in: "org_1", "Acme")])
        #expect(sections.map(\.kind) == [.personal, .organization("org_1")])
        #expect(sections.map(\.projects.count) == [0, 0])
        #expect(sections.map(\.waiting.count) == [0, 1])
    }

    // MARK: Secrets

    private func secret(_ key: String, _ folder: String? = nil, updated: Double? = nil) -> ProjectSecret {
        ProjectSecret(key: ListedName(key), folder: folder.map(ListedName.init), scope: .server, details: updated.map {
            SecretDetails(recordID: "r", valueType: .string, valueChangedAt: Date(timeIntervalSince1970: 0),
                          updatedAt: Date(timeIntervalSince1970: $0), updatedBy: nil, rotateEveryDays: nil)
        })
    }

    private func layout(_ secrets: [ProjectSecret], showing folder: String? = nil, query: String = "",
                        order: SecretSortOrder = .name) -> [String] {
        let folders = ["web", "api", "empty"].map { ProjectFolder(id: $0, name: ListedName($0)) }
        return SecretListLayout.groups(of: secrets, folders: folders, showing: folder, query: query, order: order)
            .map { "\($0.id ?? "-"): \($0.secrets.map(\.key.exact).joined(separator: " "))" }
    }

    @Test func groupsFollowTheFolders() {
        let secrets = [secret("KEY_10", "api"), secret("KEY_2", "api"), secret("KEY_10"), secret("key_3"), secret("KEY_2"),
                       secret("A", "web"), secret("B", "new")]
        #expect(layout(secrets) == ["-: KEY_2 key_3 KEY_10", "web: A", "api: KEY_2 KEY_10", "new: B"])
        #expect(layout(secrets, showing: "api") == ["api: KEY_2 KEY_10"])
        #expect(layout(secrets, showing: "empty") == [])
        #expect(layout(secrets, query: " y_1 ") == ["-: KEY_10", "api: KEY_10"])
        #expect(layout(secrets, showing: "web", query: "key") == [])
        #expect(layout([]) == [])
    }

    @Test func theNewestIsFirstByDate() {
        let secrets = [secret("NONE_B"), secret("OLD", updated: 1), secret("NEW", updated: 9), secret("TIE_10", updated: 5),
                       secret("TIE_9", updated: 5), secret("NONE_A")]
        #expect(layout(secrets, order: .dateModified) == ["-: NEW TIE_9 TIE_10 OLD NONE_A NONE_B"])
    }

    // MARK: Due dates

    @Test func countsCalendarDays() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "Europe/Berlin"))
        func day(_ text: String) throws -> Date { try Date.ISO8601FormatStyle().parse(text) }
        func days(_ now: String, _ due: String?) throws -> Int? {
            try SecretRotation(status: .ok, ageDays: 0, valueChangedAt: Date(), dueAt: due.map(day))
                .daysUntilDue(now: day(now), calendar: calendar)
        }
        #expect(try days("2026-06-10T21:59:00Z", "2026-06-10T22:01:00Z") == 1)
        #expect(try days("2026-06-10T00:00:00Z", "2026-06-10T21:00:00Z") == 0)
        #expect(try days("2026-06-10T21:00:00Z", "2026-06-10T00:00:00Z") == 0)
        #expect(try days("2026-06-10T12:00:00Z", "2026-05-30T23:00:00Z") == -10)
        // The night to summer time has 23 hours.
        #expect(try days("2026-03-28T12:00:00Z", "2026-03-30T00:00:00Z") == 2)
        #expect(try days("2026-06-10T12:00:00Z", nil) == nil)
    }
}

@Suite("What an error says")
struct ErrorTextTests {
    private static let upgrade = URL(string: "https://withrelic.com/dashboard?action=upgrade")!

    private func failed(_ text: String) -> VaultError {
        RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: ProjectFixtures.error("failed", text))
    }

    /// `packages/backend/convex/lib/access.ts`, `apps/cli/commands/project.ts` and `member.ts`.
    @Test func plansLinkToTheDashboard() {
        let readOnly = failed("Your account has no active plan, so it is read-only. You can still read and export your secrets. Choose a plan at https://withrelic.com/dashboard?action=upgrade to make changes.")
        #expect(readOnly.title == VaultError.readOnly(detail: nil).title)
        #expect(readOnly.brief == "Your account has no active plan, so it is read-only. You can still read and export your secrets.")
        #expect(readOnly.dashboardLink == Self.upgrade)

        let project = failed("Relic Pro is required to create projects. It costs $12/month or $120/year. Upgrade at: https://withrelic.com/dashboard?action=upgrade")
        #expect(project.brief == "Relic Pro is required to create projects. It costs $12/month or $120/year.")
        #expect(project.dashboardLink == Self.upgrade)

        let member = failed("Pro plan required to add collaborators. Upgrade at https://withrelic.com/dashboard?action=upgrade")
        #expect(member.brief == "Pro plan required to add collaborators.")
        #expect(member.dashboardLink == Self.upgrade)

        // `failWithUpgradePrompt` of CLI 0.16.1 prints two lines on stderr.
        let lines = RelicCLIClient.classifyFailure(status: 1, stderr: Data("✖ Pro is required.\n\n  Upgrade at: https://withrelic.com/dashboard?action=upgrade\n".utf8))
        #expect(lines.brief == "✖ Pro is required.")
        #expect(lines.dashboardLink == Self.upgrade)
    }

    @Test func aPlanErrorHasTheLinkOfItsDocument() {
        let error = RelicCLIClient.classifyFailure(status: 1, stderr: Data(), stdout: ProjectFixtures.planJSON)
        #expect(error.title == "Plan required")
        #expect(error.brief == "Relic Pro is required to create projects. It costs $12/month or $120/year.")
        #expect(error.dashboardLink == Self.upgrade)

        let page = URL(string: "https://withrelic.com/pricing")!
        let own = VaultError.planRequired(detail: "Needs a plan. Upgrade at https://withrelic.com/dashboard?action=upgrade", upgradeURL: page)
        #expect(own.dashboardLink == page)
        #expect(own.brief == "Needs a plan.")
        let sentence = VaultError.planRequired(detail: "Needs a plan. Upgrade at https://withrelic.com/dashboard?action=upgrade", upgradeURL: nil)
        #expect(sentence.dashboardLink == Self.upgrade)
        let bare = VaultError.planRequired(detail: nil, upgradeURL: nil)
        #expect(bare.message == "Your plan doesn't cover this." && bare.brief == bare.message)
        #expect(bare.dashboardLink == nil)
    }

    @Test func tooManyRequestsSaysHowLongToWait() {
        for (seconds, text) in [(0, "in a moment"), (-1, "in a moment"), (1, "in 1 second"), (12, "in 12 seconds")] {
            let error = VaultError.rateLimited(retryAfterSeconds: seconds)
            #expect(error.title == "Too many requests")
            #expect(error.message == "Relic got too many requests. Try again \(text).")
            #expect(error.brief == error.message)
            #expect(error.dashboardLink == nil)
        }
    }

    @Test(arguments: [
        "https://checkout.example.com/c/pay/cs_live_0123456789abcdef0123456789abcdef", "https://example.com/x",
        "https://withrelic.com.example/x", "https://withrelic.com@example.com/x", "https://withrelic.com:8443/x",
        "https://withrelic.com/" + String(repeating: "a", count: 300),
    ])
    func anotherLinkOpensTheDashboard(_ link: String) {
        let error = failed("Project limit reached. Upgrade at: \(link)")
        #expect(error.brief == "Project limit reached.")
        #expect(error.dashboardLink == URL(string: "https://withrelic.com/dashboard"))
    }

    @Test(arguments: [
        #"Project "Upgrade at: https://withrelic.com/x" is odd"#,
        #"Cannot rename to "Upgrade at: https://withrelic.com/x"#,
        #"Name "a Upgrade at https://withrelic.com/x""#,
        "See https://withrelic.com/dashboard",
        "Upgrade at some point",
        "Upgrade at https://withrelic.com/x failed",
    ])
    func otherTextIsNotALink(_ text: String) {
        #expect(failed(text).dashboardLink == nil)
        #expect(failed(text).brief == text)
    }

    @Test func briefNeverRepeatsTheTitle() {
        #expect(VaultError.timedOut.brief == "The Relic CLI timed out.")
        #expect(VaultError.network(detail: nil).brief == "Couldn’t reach Relic. Check your network connection.")
        #expect(VaultError.network(detail: "Couldn't reach Relic (x).").brief == "Couldn't reach Relic (x).")
        #expect(VaultError.invalidOutput.brief == "The Relic CLI gave an unexpected response.")
        #expect(VaultError.outputTooLarge.brief == VaultError.invalidOutput.brief)
        #expect(VaultError.unsupportedCLI.brief == "This needs a newer Relic CLI. Update it and trust it again.")
        for error in [VaultError.busy, .readOnly(detail: nil), .notFound(.item, detail: "Gone."), .invalidInput("Enter a name."), .outcomeUnknown] {
            #expect(error.brief == error.message)
            #expect(error.dashboardLink == nil)
        }
    }

    @Test func tellsWhichErrorsAreAboutTheSession() {
        for error in [VaultError.signedOut(detail: nil), .cliLocked(detail: nil), .passwordIncorrect(detail: nil), .noKeys(detail: nil),
                      .launchFailed, .notConfigured, .untrustedExecutable(.notFound)] {
            #expect(error.isAboutSession)
        }
        for error in [VaultError.network(detail: nil), .timedOut, .unsupportedCLI, .locked, .authenticationFailed, .commandFailed(status: 1, detail: nil),
                      .rateLimited(retryAfterSeconds: 1), .planRequired(detail: nil, upgradeURL: nil), .signInDenied, .signInExpired,
                      .recoveryCodeInvalid, .recoveryCodeWrong, .noRecoveryCode, .deviceRequestDenied, .deviceRequestExpired, .deviceCodeMismatch] {
            #expect(!error.isAboutSession)
        }
    }
}
