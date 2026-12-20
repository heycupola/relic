import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptWithAES,
  encryptPrivateKeyWithPassword,
  encryptSecret,
  encryptWithAES,
  generateAESKey,
  generateSalt,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  randomString,
  setPlan,
  type TestUser,
} from "./setup";

const DAY_MS = 24 * 60 * 60 * 1000;
// Shape-valid but meaningless; only used for rows the test never opens.
const SYNTHETIC_WRAPPED_KEY = `${"A".repeat(342)}==`;
const SYNTHETIC_CIPHERTEXT = "c3ludGhldGljLWNpcGhlcnRleHQ=";

type Envelope = { ciphertext: string; wrappedKey: string };
type VaultRewrap = { ref: string; revision: number; wrappedKey: string };

async function seal(publicKey: string, payload: Record<string, string>): Promise<Envelope> {
  const dataKey = await generateAESKey();
  return {
    ciphertext: await encryptWithAES(dataKey, JSON.stringify(payload)),
    wrappedKey: await wrapAESKeyWithRSA(dataKey, await importPublicKey(publicKey)),
  };
}

async function open(privateKey: CryptoKey, item: Envelope): Promise<Record<string, string>> {
  const dataKey = await unwrapAESKeyWithRSA(item.wrappedKey, privateKey);
  return JSON.parse(await decryptWithAES(dataKey, item.ciphertext));
}

async function rewrap(wrappedKey: string, from: CryptoKey, toPublicKey: string): Promise<string> {
  const dataKey = await unwrapAESKeyWithRSA(wrappedKey, from);
  return await wrapAESKeyWithRSA(dataKey, await importPublicKey(toPublicKey));
}

describe("Credential lifecycle", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;

  async function putItem(user: TestUser, payload: Record<string, string>) {
    const ref = crypto.randomUUID();
    const { revision } = await user.asUser.mutation(api.vault.put, {
      ref,
      expectedRevision: 0,
      ownerId: user.userId,
      publicKey: user.publicKey!,
      ...(await seal(user.publicKey!, payload)),
    });
    return { ref, revision };
  }

  async function vaultRows(ownerId: string): Promise<Doc<"vaultItem">[]> {
    return await t.run(
      async (ctx) =>
        await ctx.db
          .query("vaultItem")
          .withIndex("by_owner_ref", (q) => q.eq("ownerId", ownerId))
          .collect(),
    );
  }

  async function createProject(owner: TestUser) {
    const { encryptedProjectKey, projectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey,
      name: `credential-${randomString()}`,
    });
    if (result.status !== "success" || !result.projectId) {
      throw new Error(`Project creation failed: ${result.message}`);
    }
    return { id: result.projectId as Id<"project">, key: projectKey };
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [alice, bob, carol] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
  }, 60_000);

  afterEach(() => {
    mockBilling.reset();
    vi.useRealTimers();
  });

  describe("key rotation with a populated vault", () => {
    let project: { id: Id<"project">; key: CryptoKey };
    let first: { ref: string; revision: number };
    let second: { ref: string; revision: number };
    let bobItem: { ref: string; revision: number };
    let next: Awaited<ReturnType<typeof createUserKeys>>;
    let nextPrivateKey: CryptoKey;

    function rotate(
      rewrappedVaultItems: VaultRewrap[] | undefined,
      rewrappedOwnedProjects: { projectId: Id<"project">; newEncryptedProjectKey: string }[],
    ) {
      return alice.asUser.mutation(api.userKey.rotateUserKeys, {
        newPublicKey: next.publicKey,
        newEncryptedPrivateKey: next.encryptedPrivateKey,
        newSalt: next.salt,
        rewrappedShares: [],
        rewrappedOwnedProjects,
        rewrappedVaultItems,
      });
    }

    async function validVaultRewraps(): Promise<Record<string, VaultRewrap>> {
      const rewraps: Record<string, VaultRewrap> = {};
      for (const row of await vaultRows(alice.userId)) {
        rewraps[row.ref] = {
          ref: row.ref,
          revision: row.revision,
          wrappedKey: await rewrap(row.wrappedKey, alice.privateKey!, next.publicKey),
        };
      }
      return rewraps;
    }

    async function validProjectRewrap() {
      return {
        projectId: project.id,
        newEncryptedProjectKey: await wrapAESKeyWithRSA(
          project.key,
          await importPublicKey(next.publicKey),
        ),
      };
    }

    async function snapshot() {
      const user = await alice.asUser.query(api.user.getCurrentUser, {});
      const projectRow = await t.run(async (ctx) => await ctx.db.get(project.id));
      return {
        publicKey: user.publicKey,
        encryptedPrivateKey: user.encryptedPrivateKey,
        salt: user.salt,
        projectKey: projectRow?.encryptedProjectKey,
        vault: await vaultRows(alice.userId),
      };
    }

    beforeEach(async () => {
      project = await createProject(alice);
      first = await putItem(alice, { kind: "api", token: "synthetic-first-not-real" });
      second = await putItem(alice, { kind: "api", token: "synthetic-second-v1" });
      // A second revision has a fresh data key, so a rewrap of revision 1 is stale.
      const { revision } = await alice.asUser.mutation(api.vault.put, {
        ref: second.ref,
        expectedRevision: second.revision,
        ownerId: alice.userId,
        publicKey: alice.publicKey!,
        ...(await seal(alice.publicKey!, { kind: "api", token: "synthetic-second-v2" })),
      });
      second = { ref: second.ref, revision };
      bobItem = await putItem(bob, { kind: "note", body: "synthetic-bob-not-real" });

      next = await createUserKeys(alice.password!);
      nextPrivateKey = await decryptPrivateKeyWithPassword(
        next.encryptedPrivateKey,
        alice.password!,
        next.salt,
      );
    }, 60_000);

    test("rejects missing, duplicate, stale, foreign or malformed vault entries without writing anything", async () => {
      expect(second.revision).toBe(2);
      const rewraps = await validVaultRewraps();
      const a = rewraps[first.ref]!;
      const b = rewraps[second.ref]!;
      const currentB = (await vaultRows(alice.userId)).find((row) => row.ref === second.ref)!;
      const projectRewrap = await validProjectRewrap();
      const before = await snapshot();
      const bobBefore = await vaultRows(bob.userId);

      const cases: Array<[string, VaultRewrap[] | undefined, boolean?]> = [
        ["an omitted vault list", undefined],
        ["an empty vault list", []],
        ["a missing item", [a]],
        ["a duplicated item in place of another", [a, a]],
        ["a duplicated item alongside every item", [a, b, a]],
        ["a stale revision", [a, { ...b, revision: b.revision - 1 }]],
        ["a future revision", [a, { ...b, revision: b.revision + 1 }]],
        ["another user's item in place of one", [a, { ...b, ref: bobItem.ref, revision: 1 }]],
        ["another user's item in addition", [a, b, { ...b, ref: bobItem.ref, revision: 1 }]],
        ["an unknown reference", [a, { ...b, ref: crypto.randomUUID() }]],
        ["a malformed reference", [a, { ...b, ref: "not-a-uuid" }]],
        ["a truncated wrapped key", [a, { ...b, wrappedKey: b.wrappedKey.slice(0, -4) }]],
        ["a non-base64 wrapped key", [a, { ...b, wrappedKey: `${"!".repeat(342)}==` }]],
        ["the still-current wrapped key", [a, { ...b, wrappedKey: currentB.wrappedKey }]],
        ["a complete vault list but a missing project key", [a, b], false],
      ];

      for (const [label, entries, includeProject = true] of cases) {
        try {
          await expectConvexError(
            () => rotate(entries, includeProject ? [projectRewrap] : []),
            ErrorCode.INVALID_OPERATION,
            "Cannot rotate keys",
          );
          expect(await snapshot()).toEqual(before);
        } catch (error) {
          throw new Error(`${label}: ${(error as Error).message}`);
        }
      }

      expect(await vaultRows(bob.userId)).toEqual(bobBefore);
      for (const row of before.vault) {
        await expect(open(alice.privateKey!, row)).resolves.toBeTruthy();
      }
    });

    test("a complete rewrap opens the same ciphertext under the new key pair", async () => {
      const before = await vaultRows(alice.userId);
      const bobBefore = await vaultRows(bob.userId);
      const rewraps = await validVaultRewraps();

      const result = await rotate(
        [rewraps[second.ref]!, rewraps[first.ref]!],
        [await validProjectRewrap()],
      );
      expect(result).toMatchObject({ success: true, ownedProjectsUpdated: 1, sharesUpdated: 0 });

      const user = await alice.asUser.query(api.user.getCurrentUser, {});
      expect(user.publicKey).toBe(next.publicKey);

      const { items, cursor } = await alice.asUser.query(api.vault.list, { cursor: null });
      expect(cursor).toBeNull();
      expect(items).toHaveLength(2);
      for (const item of items) {
        const old = before.find((row) => row.ref === item.ref)!;
        expect(item).toEqual({
          ref: old.ref,
          revision: old.revision,
          updatedAt: old.updatedAt,
          ciphertext: old.ciphertext,
          wrappedKey: rewraps[item.ref]!.wrappedKey,
        });
        expect(await open(nextPrivateKey, item)).toEqual(await open(alice.privateKey!, old));
        await expect(open(alice.privateKey!, item)).rejects.toThrow();
      }
      expect(
        await open(
          nextPrivateKey,
          items.find((i) => i.ref === second.ref)!,
        ),
      ).toEqual({
        kind: "api",
        token: "synthetic-second-v2",
      });

      const projectRow = await t.run(async (ctx) => await ctx.db.get(project.id));
      await expect(
        unwrapAESKeyWithRSA(projectRow!.encryptedProjectKey, nextPrivateKey),
      ).resolves.toBeTruthy();

      expect(await vaultRows(bob.userId)).toEqual(bobBefore);

      // The rotated item is still writable at its unchanged revision under the new key.
      const updated = await alice.asUser.mutation(api.vault.put, {
        ref: first.ref,
        expectedRevision: first.revision,
        ownerId: alice.userId,
        publicKey: next.publicKey,
        ...(await seal(next.publicKey, { kind: "api", token: "synthetic-first-v2" })),
      });
      expect(updated.revision).toBe(first.revision + 1);
    });

    test("a password update keeps the vault and its wrapped keys", async () => {
      const before = await vaultRows(alice.userId);
      const newPassword = `synthetic-password-${randomString(12)}`;
      const newSalt = generateSalt();

      await alice.asUser.mutation(api.userKey.updatePassword, {
        newEncryptedPrivateKey: await encryptPrivateKeyWithPassword(
          alice.privateKey!,
          newPassword,
          newSalt,
        ),
        newSalt,
      });

      expect(await vaultRows(alice.userId)).toEqual(before);

      const user = await alice.asUser.query(api.user.getCurrentUser, {});
      expect(user.publicKey).toBe(alice.publicKey);
      expect(user.salt).toBe(newSalt);
      const privateKey = await decryptPrivateKeyWithPassword(
        user.encryptedPrivateKey!,
        newPassword,
        user.salt!,
      );
      await expect(
        decryptPrivateKeyWithPassword(user.encryptedPrivateKey!, alice.password!, user.salt!),
      ).rejects.toThrow();

      const { items } = await alice.asUser.query(api.vault.list, { cursor: null });
      const opened = await Promise.all(items.map((item) => open(privateKey, item)));
      expect(opened).toEqual(
        expect.arrayContaining([
          { kind: "api", token: "synthetic-first-not-real" },
          { kind: "api", token: "synthetic-second-v2" },
        ]),
      );

      // The retained vault still has to be rewrapped by a later rotation.
      await expectConvexError(
        () => rotate(undefined, [{ projectId: project.id, newEncryptedProjectKey: "x" }]),
        ErrorCode.INVALID_OPERATION,
      );
      expect(await vaultRows(alice.userId)).toEqual(before);
    });
  });

  describe("account deletion cascade", () => {
    async function createDevProject(owner: TestUser) {
      const project = await createProject(owner);
      const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
        projectId: project.id,
        name: "development",
      });
      await owner.asUser.mutation(api.secret.createSecret, {
        encryptedValue: await encryptSecret(project.key, `synthetic-${randomString()}`),
        environmentId,
        key: "API_KEY",
        valueType: "string",
      });
      return { ...project, environmentId };
    }

    function createPreview(owner: TestUser, projectId: Id<"project">) {
      return owner.asUser.mutation(api.preview.create, {
        projectId,
        name: "feature-a",
        sourceEnvironment: "development",
        keys: ["API_KEY"],
        ttlMs: DAY_MS,
      });
    }

    function fileRequest(requester: TestUser, projectId: Id<"project">) {
      return requester.asUser.mutation(api.accessRequest.create, {
        projectId,
        environment: "development",
        keys: ["API_KEY"],
      });
    }

    function syntheticRequest(
      projectId: Id<"project">,
      ownerId: string,
      requesterId: string,
      now: number,
    ) {
      return {
        projectId,
        ownerId,
        requesterId,
        recipientKeyFingerprint: "0".repeat(64),
        environmentName: "development",
        keys: ["API_KEY"],
        requestedDurationMs: DAY_MS / 24,
        status: "denied" as const,
        pendingUntil: now,
        events: [{ type: "requested" as const, actorId: requesterId, at: now }],
        fetchCount: 0,
        createdAt: now,
        updatedAt: now,
      };
    }

    test("removes the vault, previews, owned project requests and outgoing requests across continuations", async () => {
      vi.useFakeTimers();
      await setPlan(t, alice.userId, "pro");
      await setPlan(t, bob.userId, "pro");

      const aliceProject = await createDevProject(alice);
      const bobProject = await createDevProject(bob);

      await createPreview(alice, aliceProject.id);
      const bobPreview = await createPreview(bob, bobProject.id);

      await fileRequest(bob, aliceProject.id);
      await fileRequest(carol, aliceProject.id);
      await fileRequest(alice, bobProject.id);
      const carolIntoBob = await fileRequest(carol, bobProject.id);

      await putItem(alice, { kind: "api", token: "synthetic-alice-not-real" });
      await putItem(bob, { kind: "note", body: "synthetic-bob-1" });
      await putItem(bob, { kind: "note", body: "synthetic-bob-2" });
      const bobVault = await vaultRows(bob.userId);

      // Volume beyond one batch's envelope budget forces the cascade to reschedule itself.
      await t.run(async (ctx) => {
        const now = Date.now();
        for (let i = 0; i < 25; i++) {
          await ctx.db.insert(
            "accessRequest",
            syntheticRequest(aliceProject.id, alice.userId, carol.userId, now),
          );
        }
        for (let i = 0; i < 30; i++) {
          await ctx.db.insert(
            "accessRequest",
            syntheticRequest(bobProject.id, bob.userId, alice.userId, now),
          );
        }
        for (let i = 0; i < 45; i++) {
          await ctx.db.insert("vaultItem", {
            ownerId: alice.userId,
            ref: crypto.randomUUID(),
            revision: 1,
            updatedAt: now,
            ciphertext: SYNTHETIC_CIPHERTEXT,
            wrappedKey: SYNTHETIC_WRAPPED_KEY,
          });
        }
        // Only reachable through the per-owner sweep, not the owned-project sweep.
        await ctx.db.insert("preview", {
          projectId: bobProject.id,
          ownerId: alice.userId,
          name: "stray",
          sourceEnvironmentId: bobProject.environmentId,
          sourceEnvironmentSlug: "development",
          secrets: [],
          expiresAt: now + DAY_MS,
          createdAt: now,
        });
      });

      expect(await alice.asUser.action(api.user.deleteAccount, {})).toEqual({ success: true });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      await expect(
        t.run((ctx) =>
          ctx.runQuery(components.betterAuth.user.loadUserById, { userId: alice.userId }),
        ),
      ).rejects.toThrow();

      await t.run(async (ctx) => {
        const cascades = (await ctx.db.system.query("_scheduled_functions").collect()).filter(
          (job) => job.name.includes("_cascadeDeleteUserData"),
        );
        expect(cascades.length).toBeGreaterThanOrEqual(3);
        expect(cascades.every((job) => job.state.kind === "success")).toBe(true);

        expect(await ctx.db.get(aliceProject.id)).toBeNull();
        expect(await ctx.db.get(bobProject.id)).not.toBeNull();

        const requests = await ctx.db.query("accessRequest").collect();
        expect(requests.map((r) => r._id)).toEqual([carolIntoBob.id]);

        const previews = await ctx.db.query("preview").collect();
        expect(previews.map((p) => p._id)).toEqual([bobPreview.id]);

        const vault = await ctx.db.query("vaultItem").collect();
        expect(vault).toHaveLength(bobVault.length);
        expect(vault).toEqual(expect.arrayContaining(bobVault));

        const [record] = await ctx.db.query("deletedAccount").collect();
        expect(record).toMatchObject({ projectsDeleted: 1, reason: "user_request" });
      });

      expect(await bob.asUser.query(api.preview.list, { projectId: bobProject.id })).toEqual([
        bobPreview,
      ]);
      const bobItems = await bob.asUser.query(api.vault.list, { cursor: null });
      expect(bobItems.items).toHaveLength(2);
      const carolRequests = await carol.asUser.query(api.accessRequest.listMine, {});
      expect(carolRequests.map((r) => r.id)).toEqual([carolIntoBob.id]);
    });
  });
});
