import Foundation
import Testing
@testable import RelicDesktopCore

/// What `slugOf` in `apps/cli/lib/location.ts` returned for each name. Generated with it, not written by hand.
private let slugVectors: [(String, String)] = [
    ("payments", "payments"),
    ("Payments", "payments"),
    ("API Keys", "api-keys"),
    ("api-keys", "api-keys"),
    ("  API   Keys  ", "api-keys"),
    ("API\u{9}Keys", "api-keys"),
    ("API\u{A0}Keys", "api-keys"),
    ("API\u{2003}Keys", "api-keys"),
    ("API\u{2028}Keys", "api-keys"),
    ("\u{FEFF}API Keys\u{FEFF}", "api-keys"),
    ("API\u{85}Keys", "apikeys"),
    ("API\u{200B}Keys", "apikeys"),
    ("API\u{180E}Keys", "apikeys"),
    ("api_keys", "api_keys"),
    ("api--keys", "api--keys"),
    ("api - keys", "api---keys"),
    ("(staging) v2.1", "staging-v21"),
    ("( a )", "-a-"),
    (" (a) ", "a"),
    ("a.b/c", "abc"),
    ("Gr\u{F6}\u{DF}e", "gre"),
    ("\u{C4}pfel", "pfel"),
    ("\u{65E5}\u{672C}\u{8A9E}", ""),
    ("\u{212A}elvin", "kelvin"),
    ("\u{130}stanbul", "istanbul"),
    ("ISTANBUL", "istanbul"),
    ("I\u{307}", "i"),
    ("\u{391}\u{3A3}", ""),
    ("emoji \u{1F511} keys", "emoji-keys"),
    ("a\u{301}b", "ab"),
    ("\u{FF21}\u{FF11}", ""),
    ("", ""),
    ("   ", ""),
    ("---", "---"),
    ("-a-", "-a-"),
    ("a\u{A}b", "a-b"),
    ("a\u{D}\u{A}b", "a-b"),
    ("x\u{B}Y\u{C}Z", "x-y-z"),
    ("1st Folder", "1st-folder"),
    ("__init__", "__init__"),
    ("CamelCase Name", "camelcase-name"),
    ("\u{1680}a\u{1680}", "a"),
    ("a\u{202F}b\u{205F}c\u{3000}d", "a-b-c-d"),
]

/// A secret as "KEY", or as "folder/KEY".
private func secret(_ path: String) -> ProjectSecret {
    let parts = path.split(separator: "/", maxSplits: 1).map(String.init)
    return ProjectFixtures.secretRow(parts.last!, folder: parts.count == 2 ? parts[0] : nil)
}

private func list(_ paths: [String], omitted: Int = 0) -> SecretList {
    SecretList(secrets: paths.map(secret), omitted: omitted)
}

private func compare(_ base: [String], _ other: [String]) -> EnvironmentComparison {
    EnvironmentComparison(base: list(base), other: list(other))
}

private func paths(_ rows: [EnvironmentComparison.Row]) -> [String] {
    rows.map { [$0.folder?.exact, $0.key.exact].compactMap { $0 }.joined(separator: "/") }
}

@Suite("Comparing two environments")
struct EnvironmentComparisonTests {
    @Test(arguments: slugVectors.indices)
    func slugsAreTheCLIs(_ index: Int) {
        let (name, slug) = slugVectors[index]
        // By scalars: Swift's `==` calls two spellings of one text equal.
        #expect(Array(NameSlug.of(name).unicodeScalars) == Array(slug.unicodeScalars))
    }

    @Test func comparesTheKeysOutsideOfFolders() {
        let found = compare(["BOTH", "BASE"], ["OTHER", "BOTH"])
        #expect(paths(found.onlyInBase) == ["BASE"] && paths(found.onlyInOther) == ["OTHER"])
        #expect(found.inBoth == 1 && found.omitted == 0)
    }

    @Test func keysMatchExactly() {
        let found = compare(["Key", "e\u{301}"], ["KEY", "\u{E9}"])
        #expect(found.onlyInBase.count == 2 && found.onlyInOther.count == 2 && found.inBoth == 0)
    }

    @Test func scopeAndTypePlayNoPart() {
        let base = SecretList(secrets: [ProjectSecret(key: ListedName("KEY"), scope: .client)])
        let other = SecretList(secrets: [ProjectSecret(key: ListedName("KEY"), scope: nil)])
        #expect(EnvironmentComparison(base: base, other: other).inBoth == 1)
    }

    @Test func foldersMatchByTheirSlug() {
        let found = compare(["API Keys/BOTH", "API Keys/BASE"], ["api-keys/BOTH", "api-keys/OTHER"])
        #expect(paths(found.onlyInBase) == ["API Keys/BASE"] && paths(found.onlyInOther) == ["api-keys/OTHER"])
        #expect(found.inBoth == 1)
    }

    @Test func aFolderOfOneSideHasAllItsSecretsThere() {
        let found = compare(["web/A", "web/B", "C"], ["C"])
        #expect(paths(found.onlyInBase) == ["web/A", "web/B"] && found.onlyInOther.isEmpty && found.inBoth == 1)
    }

    @Test func aFolderIsAnotherPlaceThanNoFolder() {
        let found = compare(["KEY"], ["web/KEY"])
        #expect(paths(found.onlyInBase) == ["KEY"] && paths(found.onlyInOther) == ["web/KEY"] && found.inBoth == 0)
        // Also for a folder whose slug is empty.
        #expect(compare(["KEY"], ["\u{65E5}\u{672C}/KEY"]).inBoth == 0)
    }

    @Test func secretsOutsideOfFoldersAreFirst() {
        let shuffled = ["web/A", "KEY_10", "Api 10/Z", "api 2/B", "KEY_2", "api 2/A", "a"]
        let sorted = ["a", "KEY_2", "KEY_10", "api 2/A", "api 2/B", "Api 10/Z", "web/A"]
        #expect(paths(compare(shuffled, []).onlyInBase) == sorted)
        #expect(paths(compare([], shuffled.reversed()).onlyInOther) == sorted)
    }

    @Test func omittedRowsOfBothAreCounted() {
        let found = EnvironmentComparison(base: list(["A"], omitted: 2), other: list(["A"], omitted: 3))
        #expect(found.omitted == 5 && found.inBoth == 1)
    }

    @Test func twoEmptyListsHaveNothing() {
        let found = compare([], [])
        #expect(found.onlyInBase.isEmpty && found.onlyInOther.isEmpty && found.inBoth == 0 && found.omitted == 0)
    }

    @Test func twoFoldersWithOneSlugKeepTheirRows() {
        let found = compare(["API/A", "api/A", "API/B", "api/B"], ["Api/A"])
        #expect(Set(paths(found.onlyInBase)) == ["API/B", "api/B"] && Set(found.onlyInBase.map(\.id)).count == 2)
        // Both of the base's are there in the other.
        #expect(found.inBoth == 2 && found.onlyInOther.isEmpty)
    }
}

@MainActor
private struct Setup {
    let client: MockProjectClient
    let vault: VaultStore
    let store: ProjectStore
    let prompt = MockAuthenticator()

    /// `env_1` is production, `env_2` is dev, and `env_3` is in another project.
    init() async {
        let client = MockProjectClient(projects: [
            ProjectFixtures.project(),
            ProjectFixtures.project("prj_2", name: "Site", environments: [ProjectFixtures.environment("env_3", "live")]),
        ])
        self.client = client
        let items = MockVaultClient()
        vault = VaultStore(makeClient: { items }, authenticator: MockAuthenticator(), requiresAuthentication: { false })
        store = ProjectStore(vault: vault, makeClient: { client }, authenticator: prompt, clipboard: MockClipboard())
        await vault.unlock()
        await store.loadProjects()
        await client.setSecrets(.success(list(["BOTH", "BASE"], omitted: 1)), in: "production")
        await client.setSecrets(.success(list(["BOTH", "OTHER"])), in: "dev")
        await client.resetCalls()
    }

    func holding(_ call: String) async { while await !client.isHolding(call) { await Task.yield() } }
    var calls: [String] { get async { await client.calls } }
}

@MainActor
@Suite("Comparing two environments in the store")
struct EnvironmentComparisonStoreTests {
    @Test func bothListsAreLoadedAndNothingChanges() async throws {
        let setup = await Setup(), store = setup.store
        // One of the two is on screen already.
        await store.loadSecrets(in: "env_1")
        await setup.client.setSecrets(.success(list(["BOTH", "NEWER"])), in: "production")
        await setup.client.resetCalls()
        let before = store.contents

        let found = try await store.compareSecrets(of: "env_1", with: "env_2")
        #expect(paths(found.onlyInBase) == ["NEWER"] && paths(found.onlyInOther) == ["OTHER"] && found.inBoth == 1)
        #expect(await setup.calls.sorted() == ["secrets dev", "secrets production"])
        #expect(store.contents == before && store.contents["env_1"]?.secrets.contains { $0.key.exact == "BASE" } == true)
        #expect(!store.isChanging && setup.prompt.calls == 0)

        let reversed = try await store.compareSecrets(of: "env_2", with: "env_1")
        #expect(reversed.onlyInBase == found.onlyInOther && reversed.onlyInOther == found.onlyInBase)
    }

    @Test func theTwoListsLoadAtOnce() async throws {
        let setup = await Setup()
        await setup.client.hold("secrets production")
        await setup.client.hold("secrets dev")
        let loading = Task { try await setup.store.compareSecrets(of: "env_1", with: "env_2") }
        await setup.holding("secrets production")
        await setup.holding("secrets dev")
        await setup.client.release("secrets production")
        await setup.client.release("secrets dev")
        #expect(try await loading.value.omitted == 1)
    }

    @Test func whatCannotBeComparedLoadsNothing() async {
        let setup = await Setup(), store = setup.store
        await #expect(throws: VaultError.invalidInput("Choose two different environments.")) {
            _ = try await store.compareSecrets(of: "env_1", with: "env_1")
        }
        await #expect(throws: VaultError.invalidInput("Choose two environments of the same project.")) {
            _ = try await store.compareSecrets(of: "env_1", with: "env_3")
        }
        for (base, other) in [("env_9", "env_1"), ("env_1", "env_9")] {
            await #expect(throws: VaultError.notFound(.environment, detail: nil)) {
                _ = try await store.compareSecrets(of: base, with: other)
            }
        }
        #expect(await setup.calls.isEmpty)
    }

    @Test(arguments: ["production", "dev"])
    func aListThatFailsFailsTheComparison(_ environment: String) async {
        let setup = await Setup()
        await setup.client.setSecrets(.failure(.timedOut), in: environment)
        await #expect(throws: VaultError.timedOut) { _ = try await setup.store.compareSecrets(of: "env_1", with: "env_2") }
        #expect(await !setup.calls.contains("project prj_1"))
    }

    @Test func anEnvironmentThatIsGoneLoadsTheProject() async {
        let setup = await Setup()
        await setup.client.setSecrets(.failure(.notFound(.environment, detail: nil)), in: "dev")
        await #expect(throws: VaultError.notFound(.environment, detail: nil)) {
            _ = try await setup.store.compareSecrets(of: "env_1", with: "env_2")
        }
        #expect(await setup.calls.last == "project prj_1")
    }

    @Test func aLockEndsAComparison() async {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("secrets dev")
        let loading = Task { try await store.compareSecrets(of: "env_1", with: "env_2") }
        await setup.holding("secrets dev")
        setup.vault.lock()
        await setup.client.release("secrets dev")
        await #expect(throws: VaultError.locked) { _ = try await loading.value }
        await #expect(throws: VaultError.locked) { _ = try await store.compareSecrets(of: "env_1", with: "env_2") }
    }

    @Test func itRunsBesideAChange() async throws {
        let setup = await Setup(), store = setup.store
        await setup.client.hold("rename project")
        let changing = Task { try await store.renameProject("prj_1", to: "Store") }
        await setup.holding("rename project")
        #expect(store.isChanging)
        #expect(try await store.compareSecrets(of: "env_1", with: "env_2").inBoth == 1)
        #expect(store.isChanging)
        await setup.client.release("rename project")
        try await changing.value
    }
}
