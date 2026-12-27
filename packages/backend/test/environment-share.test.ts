import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptSecret,
  decryptWithAES,
  encryptSecret,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openPublication, preparePublication } from "../../../apps/cli/lib/environment-share";
import { api, components, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { fingerprintPublicKey } from "../convex/lib/accessRequestSchema";
import { ErrorCode } from "../convex/lib/errors";
import { SecretValueType } from "../convex/lib/types";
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

const share = api.environmentShare;
const DAY_MS = 24 * 60 * 60 * 1000;
const SYNTHETIC = {
  DATABASE_URL: "postgres://synthetic:not-real@db.invalid:5432/app",
  STRIPE_SECRET_KEY: "sk_test_synthetic_not_a_real_key",
  STAGING_TOKEN: "synthetic-staging-only",
};

type Review = FunctionReturnType<typeof share.review>;
type PublishArgs = FunctionArgs<typeof share.publish>;
type Snapshot = { descriptor: Review["descriptor"]; values: Record<string, string> };

describe("Environment shares", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let dave: TestUser;
  let projectId: Id<"project">;
  let projectKey: CryptoKey;
  let encryptedProjectKey: string;
  let production: Id<"environment">;
  let staging: Id<"environment">;
  let folderId: Id<"folder">;
  let secretIds: Record<keyof typeof SYNTHETIC, Id<"secret">>;

  const target = (email = bob.email, environment = "production", project = projectId) => ({
    target: { projectId: project, environment, email },
  });

  async function createProject(owner: TestUser) {
    const keys = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey: keys.encryptedProjectKey,
      name: `project-${randomString()}`,
    });
    if (result.status !== "success" || !result.projectId) throw new Error(result.message);
    return { id: result.projectId as Id<"project">, encryptedProjectKey: keys.encryptedProjectKey };
  }

  async function addSecret(
    environmentId: Id<"environment">,
    key: string,
    value: string,
    folder?: Id<"folder">,
  ) {
    const { id } = await alice.asUser.mutation(api.secret.createSecret, {
      environmentId,
      folderId: folder,
      key,
      encryptedValue: await encryptSecret(projectKey, value),
      valueType: SecretValueType.String,
    });
    return id;
  }

  /** Exercise the actual client codec, not another test-only wire format. */
  async function seal(review: Review): Promise<Omit<PublishArgs, "shareId">> {
    return preparePublication(
      review,
      alice.userId,
      async () => true,
      async () => alice.privateKey!,
    );
  }

  async function publishNew(email = bob.email, environment = "production") {
    const review = await alice.asUser.mutation(share.review, target(email, environment));
    return await alice.asUser.mutation(share.publish, await seal(review));
  }

  async function refresh(shareId: Id<"environmentShare">) {
    const review = await alice.asUser.mutation(share.review, { target: { shareId } });
    return await alice.asUser.mutation(share.publish, { shareId, ...(await seal(review)) });
  }

  const resolve = (user: TestUser, shareId: Id<"environmentShare">) =>
    user.asUser.mutation(share.resolve, { shareId });

  async function open(user: TestUser, shareId: Id<"environmentShare">): Promise<Snapshot> {
    const result = await resolve(user, shareId);
    const dataKey = await unwrapAESKeyWithRSA(result.wrappedKey, user.privateKey!);
    return JSON.parse(await decryptWithAES(dataKey, result.ciphertext));
  }

  const rows = () => t.run((ctx) => ctx.db.query("environmentShare").collect());

  async function updateUser(user: TestUser, update: Record<string, unknown>) {
    await t.run((ctx) =>
      ctx.runMutation(components.betterAuth.adapter.updateOne, {
        input: { model: "user", where: [{ field: "_id", value: user.userId }], update },
      }),
    );
  }

  async function editSecret(secretId: Id<"secret">, value: string) {
    await alice.asUser.mutation(api.secret.updateSecret, {
      secretId,
      updates: {
        encryptedValue: await encryptSecret(projectKey, value),
        valueType: SecretValueType.String,
      },
    });
  }

  /** A complete project rekey: new wrapped key, version bump and every secret re-encrypted. */
  async function rekeyProject() {
    const next = await createProjectKey(alice.publicKey!);
    const nextKey = await unwrapAESKeyWithRSA(next.encryptedProjectKey, alice.privateKey!);
    const version = (await t.run((ctx) => ctx.db.get(projectId)))!.keyVersion + 1;
    await t.mutation(internal.project._rotateProjectKey, {
      projectId,
      newEncryptedProjectKey: next.encryptedProjectKey,
      newKeyVersion: version,
    });
    const secrets = await t.run((ctx) => ctx.db.query("secret").collect());
    for (const secret of secrets.filter((s) => s.projectId === projectId)) {
      const value = await decryptSecret(projectKey, secret.encryptedValue);
      const encryptedValue = await encryptSecret(nextKey, value);
      await t.run((ctx) =>
        ctx.db.patch(secret._id, { encryptedValue, encryptionKeyVersion: version }),
      );
    }
    projectKey = nextKey;
    encryptedProjectKey = next.encryptedProjectKey;
  }

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [alice, bob, carol, dave] = (await getTestUsers(t, 4)) as [
      TestUser,
      TestUser,
      TestUser,
      TestUser,
    ];
    // Better Auth stores emails lowercased at sign-up; the synthetic fixtures do not.
    for (const user of [alice, bob, carol, dave]) {
      user.email = user.email.toLowerCase();
      await updateUser(user, { email: user.email });
    }
    await setPlan(t, alice.userId, "pro");

    const project = await createProject(alice);
    projectId = project.id;
    encryptedProjectKey = project.encryptedProjectKey;
    projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, alice.privateKey!);
    const env = (name: string) =>
      alice.asUser.mutation(api.environment.createEnvironment, { projectId, name });
    production = (await env("production")).id;
    staging = (await env("staging")).id;
    folderId = (
      await alice.asUser.mutation(api.folder.createFolder, {
        environmentId: production,
        name: "api",
      })
    ).id;
    secretIds = {
      DATABASE_URL: await addSecret(production, "DATABASE_URL", SYNTHETIC.DATABASE_URL, folderId),
      STRIPE_SECRET_KEY: await addSecret(
        production,
        "STRIPE_SECRET_KEY",
        SYNTHETIC.STRIPE_SECRET_KEY,
      ),
      STAGING_TOKEN: await addSecret(staging, "STAGING_TOKEN", SYNTHETIC.STAGING_TOKEN),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  describe("publishing", () => {
    test("delivers an exact read-only snapshot of one environment to its recipient only", async () => {
      const review = await alice.asUser.mutation(
        share.review,
        target(` ${bob.email.toUpperCase()} `, "Production"),
      );
      expect(review.descriptor).toMatchObject({
        projectId,
        environmentId: production,
        environment: "production",
        ownerId: alice.userId,
        recipientId: bob.userId,
        recipientEmail: bob.email,
        recipientFingerprint: await fingerprintPublicKey(bob.publicKey!),
        revision: 1,
      });
      expect(review.recipientPublicKey).toBe(bob.publicKey);
      expect(review.entries.map(({ folder, key }) => `${folder}/${key}`).sort()).toEqual([
        "api/DATABASE_URL",
        "null/STRIPE_SECRET_KEY",
      ]);

      const shareId = await alice.asUser.mutation(share.publish, await seal(review));
      const result = await resolve(bob, shareId);
      expect(Object.keys(result).sort()).toEqual([
        "ciphertext",
        "descriptor",
        "entries",
        "wrappedKey",
      ]);
      expect(result.descriptor).toEqual(review.descriptor);
      expect(result.entries).toEqual(review.entries.map(({ folder, key }) => ({ folder, key })));
      const recipient = { id: bob.userId, publicKey: bob.publicKey! };
      const unlock = async () => bob.privateKey!;
      expect(await openPublication(result, recipient, unlock)).toEqual({
        STRIPE_SECRET_KEY: SYNTHETIC.STRIPE_SECRET_KEY,
      });
      expect(await openPublication(result, recipient, unlock, { folder: "api" })).toEqual({
        DATABASE_URL: SYNTHETIC.DATABASE_URL,
      });
      const json = JSON.stringify(result);
      expect(json).not.toContain(encryptedProjectKey);
      for (const entry of review.entries) expect(json).not.toContain(entry.encryptedValue);
      expect(Object.values(SYNTHETIC).some((value) => json.includes(value))).toBe(false);

      const snapshot = await open(bob, shareId);
      expect(snapshot.values).toEqual({
        "api/DATABASE_URL": SYNTHETIC.DATABASE_URL,
        "/STRIPE_SECRET_KEY": SYNTHETIC.STRIPE_SECRET_KEY,
      });
      await expect(unwrapAESKeyWithRSA(result.wrappedKey, carol.privateKey!)).rejects.toThrow();
      await expectConvexError(() => resolve(carol, shareId), ErrorCode.SHARE_NOT_FOUND);
      await expectConvexError(() => resolve(alice, shareId), ErrorCode.SHARE_NOT_FOUND);

      const [row] = await rows();
      expect(row).toMatchObject({
        revision: 1,
        keyCount: 2,
        recipientId: bob.userId,
        ownerId: alice.userId,
      });
    });

    test("is not project membership", async () => {
      const shareId = await publishNew();
      await open(bob, shareId);
      await expectConvexError(
        () => bob.asUser.query(api.project.getProject, { projectId }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.query(api.environment.getEnvironmentData, { environmentId: production }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(
        () => bob.asUser.query(api.secret.getSecret, { secretId: secretIds.DATABASE_URL }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      const shared = await bob.asUser.query(
        api.projectShare.listActiveSharedProjectsForCurrentUser,
        {},
      );
      expect(shared.shares).toHaveLength(0);
      await expectConvexError(
        () => bob.asUser.mutation(share.review, target(carol.email)),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });

    test("isolates environments and folders exactly", async () => {
      const stagingId = await publishNew(bob.email, "staging");
      expect((await open(bob, stagingId)).values).toEqual({
        "/STAGING_TOKEN": SYNTHETIC.STAGING_TOKEN,
      });

      for (const name of ["production!", "prod", "production-eu"]) {
        await expectConvexError(
          () => alice.asUser.mutation(share.review, target(bob.email, name)),
          ErrorCode.ENVIRONMENT_NOT_FOUND,
        );
      }
      const otherProject = await createProject(alice);
      const sealed = await seal(await alice.asUser.mutation(share.review, target()));
      await expectConvexError(
        () =>
          alice.asUser.mutation(share.publish, {
            ...sealed,
            descriptor: { ...sealed.descriptor, projectId: otherProject.id },
          }),
        ErrorCode.ENVIRONMENT_NOT_FOUND,
      );

      const productionId = await publishNew();
      await editSecret(secretIds.STAGING_TOKEN, "synthetic-staging-rotated");
      expect(Object.keys((await open(bob, productionId)).values)).toHaveLength(2);
      await expectConvexError(
        () => resolve(bob, stagingId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed",
      );

      await t.run((ctx) => ctx.db.patch(folderId, { name: "a/b" }));
      await expectConvexError(
        () => resolve(bob, productionId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "folder",
      );
      await t.run((ctx) => ctx.db.patch(folderId, { name: "api-v2" }));
      await expectConvexError(
        () => resolve(bob, productionId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed",
      );
    });

    test("rejects sources that cannot be shared as-is", async () => {
      const empty = await alice.asUser.mutation(api.environment.createEnvironment, {
        projectId,
        name: "empty",
      });
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target(bob.email, "empty")),
        ErrorCode.INVALID_RESOURCE_STATE,
        "No active secrets",
      );
      await addSecret(empty.id, "NODE_OPTIONS", "--synthetic");
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target(bob.email, "empty")),
        ErrorCode.INVALID_RESOURCE_STATE,
        "reserved",
      );
    });
  });

  describe("owner, plan and recipient checks", () => {
    test("needs a verified recipient with keys, without revealing which", async () => {
      await updateUser(carol, { emailVerified: false });
      await updateUser(dave, { publicKey: null });
      const notFound = `No account that you can share with has this email. Its owner first has to run \`relic member allow ${alice.email}\`.`;
      for (const email of [carol.email, dave.email, "nobody@withrelic.invalid"]) {
        await expectConvexError(
          () => alice.asUser.mutation(share.review, target(email)),
          ErrorCode.INVALID_RESOURCE_STATE,
          notFound,
        );
      }
      expect(await rows()).toEqual([]);

      const review = await alice.asUser.mutation(share.review, target());
      const sealed = await seal(review);
      await updateUser(bob, { emailVerified: false });
      await expectConvexError(
        () => alice.asUser.mutation(share.publish, sealed),
        ErrorCode.INVALID_RESOURCE_STATE,
        notFound,
      );
      await updateUser(bob, { emailVerified: true });
      const shareId = await alice.asUser.mutation(share.publish, sealed);
      await updateUser(bob, { emailVerified: false });
      await expectConvexError(
        () => resolve(bob, shareId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "recipient",
      );
    });

    test("only a Pro owner can share, never to themselves, members or twice", async () => {
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target(alice.email)),
        ErrorCode.INVALID_RESOURCE_STATE,
        "another",
      );

      const collaboratorKey = await wrapAESKeyWithRSA(
        projectKey,
        await importPublicKey(dave.publicKey!),
      );
      await alice.asUser.action(api.projectShare.shareProject, {
        projectId,
        userEmail: dave.email,
        encryptedProjectKey: collaboratorKey,
      });
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target(dave.email)),
        ErrorCode.INVALID_RESOURCE_STATE,
        "project-wide",
      );
      await expectConvexError(
        () => dave.asUser.mutation(share.review, target(bob.email)),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );

      const sealed = await seal(await alice.asUser.mutation(share.review, target()));
      await alice.asUser.mutation(share.publish, sealed);
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target()),
        ErrorCode.INVALID_RESOURCE_STATE,
        "Already shared",
      );
      await expectConvexError(
        () => alice.asUser.mutation(share.publish, sealed),
        ErrorCode.INVALID_RESOURCE_STATE,
        "Already shared",
      );

      const carolProject = await createProject(carol);
      await carol.asUser.mutation(api.environment.createEnvironment, {
        projectId: carolProject.id,
        name: "development",
      });
      await expectConvexError(
        () =>
          carol.asUser.mutation(share.review, target(bob.email, "development", carolProject.id)),
        ErrorCode.PRO_PLAN_REQUIRED,
      );
      await setPlan(t, alice.userId, "free");
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target(carol.email)),
        ErrorCode.PRO_PLAN_REQUIRED,
      );
      expect(await rows()).toHaveLength(1);
    });

    test("enforces the per-project share allowance", async () => {
      await t.run(async (ctx) => {
        for (let i = 0; i < 5; i++) {
          await ctx.db.insert("environmentShare", {
            projectId,
            environmentId: staging,
            ownerId: alice.userId,
            recipientId: `synthetic-recipient-${i}`,
            recipientFingerprint: "0".repeat(64),
            sourceDigest: "0".repeat(64),
            revision: 1,
            keyCount: 1,
            wrappedKey: "synthetic",
            ciphertext: "c3ludGhldGlj",
            createdAt: 0,
            updatedAt: 0,
          });
        }
      });
      await expectConvexError(
        () => alice.asUser.mutation(share.review, target()),
        ErrorCode.INVALID_RESOURCE_STATE,
        "limit reached",
      );
    });

    test("unrelated users cannot look up targets or shares", async () => {
      const shareId = await publishNew();
      for (const email of [bob.email, "nobody@withrelic.invalid"]) {
        await expectConvexError(
          () => carol.asUser.mutation(share.review, target(email)),
          ErrorCode.INSUFFICIENT_PERMISSION,
        );
      }
      for (const call of [
        () => carol.asUser.mutation(share.review, { target: { shareId } }),
        () => bob.asUser.mutation(share.review, { target: { shareId } }),
        () => carol.asUser.mutation(share.revoke, { shareId }),
        () => resolve(carol, shareId),
      ]) {
        await expectConvexError(call, ErrorCode.SHARE_NOT_FOUND);
      }
      expect(await rows()).toHaveLength(1);
    });
  });

  describe("publish binding", () => {
    test("rejects a wrong revision, recipient or a source changed since review", async () => {
      const review = await alice.asUser.mutation(share.review, target());
      const sealed = await seal(review);
      const carolFingerprint = await fingerprintPublicKey(carol.publicKey!);
      for (const descriptor of [
        { ...review.descriptor, revision: 2 },
        { ...review.descriptor, recipientFingerprint: carolFingerprint },
        { ...review.descriptor, recipientEmail: carol.email },
        { ...review.descriptor, recipientId: carol.userId, recipientEmail: carol.email },
        { ...review.descriptor, environment: "staging" },
        { ...review.descriptor, sourceDigest: "0".repeat(64) },
      ]) {
        await expectConvexError(
          () => alice.asUser.mutation(share.publish, { ...sealed, descriptor }),
          ErrorCode.INVALID_RESOURCE_STATE,
          "changed",
        );
      }
      for (const overrides of [
        { wrappedKey: "not-a-wrapped-key" },
        { ciphertext: "short" },
        { ciphertext: `${sealed.ciphertext.slice(0, -4)}!!!!` },
      ]) {
        await expectConvexError(
          () => alice.asUser.mutation(share.publish, { ...sealed, ...overrides }),
          ErrorCode.INVALID_ARGUMENTS,
        );
      }

      await editSecret(secretIds.STRIPE_SECRET_KEY, "sk_test_synthetic_changed");
      await expectConvexError(
        () => alice.asUser.mutation(share.publish, sealed),
        ErrorCode.INVALID_RESOURCE_STATE,
        "changed",
        { reviewChanged: true },
      );
      expect(await rows()).toEqual([]);
    });

    test("refreshes bind to the stored share and need fresh ciphertext", async () => {
      const shareId = await publishNew();
      const review = await alice.asUser.mutation(share.review, { target: { shareId } });
      expect(review.descriptor.revision).toBe(2);
      const sealed = await seal(review);
      const [row] = await rows();

      await expectConvexError(
        () =>
          alice.asUser.mutation(share.publish, {
            shareId,
            ...sealed,
            descriptor: { ...review.descriptor, revision: 1 },
          }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "revision",
      );
      await expectConvexError(
        () =>
          alice.asUser.mutation(share.publish, { shareId, ...sealed, ciphertext: row!.ciphertext }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "fresh",
      );
      await expectConvexError(
        () => carol.asUser.mutation(share.publish, { shareId, ...sealed }),
        ErrorCode.SHARE_NOT_FOUND,
      );
      expect(await alice.asUser.mutation(share.publish, { shareId, ...sealed })).toBe(shareId);
      expect((await rows()).map((r) => r.revision)).toEqual([2]);
    });
  });

  describe("drift", () => {
    test.each([
      [
        "a value is edited",
        "Environment changed",
        async () =>
          editSecret(secretIds.DATABASE_URL, "postgres://synthetic:edited@db.invalid/app"),
      ],
      [
        "a secret is added",
        "Environment changed",
        async () => {
          await addSecret(production, "EXTRA_KEY", "synthetic-extra");
        },
      ],
      [
        "a secret is deleted",
        "Environment changed",
        async () => {
          await alice.asUser.mutation(api.secret.deleteSecret, {
            secretId: secretIds.STRIPE_SECRET_KEY,
          });
        },
      ],
      [
        "the environment is renamed",
        "Environment changed",
        async () => {
          await alice.asUser.mutation(api.environment.updateEnvironment, {
            environmentId: production,
            name: "production-old",
          });
        },
      ],
      ["the project is rekeyed", "Environment changed", rekeyProject],
    ])("blocks fetch after %s until the owner refreshes", async (_label, message, change) => {
      const shareId = await publishNew();
      await change();
      await expectConvexError(
        () => resolve(bob, shareId),
        ErrorCode.INVALID_RESOURCE_STATE,
        message,
      );

      await refresh(shareId);
      const snapshot = await open(bob, shareId);
      expect(snapshot.descriptor.revision).toBe(2);
      expect((await resolve(bob, shareId)).descriptor.revision).toBe(2);
    });

    test("recipient key rotation blocks fetch until a refresh seals to the new key", async () => {
      const shareId = await publishNew();
      const password = `rotated-${randomString(12)}`;
      const keys = await createUserKeys(password);
      await bob.asUser.mutation(components.betterAuth.user.setKeysAndSalt, {
        userId: bob.userId,
        ...keys,
      });
      await expectConvexError(
        () => resolve(bob, shareId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "recipient changed",
      );
      const oldPrivateKey = bob.privateKey!;
      bob.privateKey = await decryptPrivateKeyWithPassword(
        keys.encryptedPrivateKey,
        password,
        keys.salt,
      );
      bob.publicKey = keys.publicKey;

      await refresh(shareId);
      const result = await resolve(bob, shareId);
      expect(result.descriptor.recipientFingerprint).toBe(
        await fingerprintPublicKey(keys.publicKey),
      );
      await expect(unwrapAESKeyWithRSA(result.wrappedKey, oldPrivateKey)).rejects.toThrow();
      expect((await open(bob, shareId)).values["api/DATABASE_URL"]).toBe(SYNTHETIC.DATABASE_URL);
    });

    test("an incomplete rekey is refused rather than published", async () => {
      const shareId = await publishNew();
      await t.run((ctx) => ctx.db.patch(projectId, { keyVersion: 99 }));
      await expectConvexError(
        () => resolve(bob, shareId),
        ErrorCode.INVALID_RESOURCE_STATE,
        "inconsistent",
      );
      await expectConvexError(
        () => alice.asUser.mutation(share.review, { target: { shareId } }),
        ErrorCode.INVALID_RESOURCE_STATE,
        "inconsistent",
      );
    });
  });

  describe("revocation", () => {
    test("owner and recipient can revoke, even after archive or downgrade", async () => {
      const archivedShare = await publishNew();
      await alice.asUser.action(api.project.archiveProject, { projectId });
      await expectConvexError(() => resolve(bob, archivedShare), ErrorCode.INSUFFICIENT_PERMISSION);
      expect(await alice.asUser.mutation(share.revoke, { shareId: archivedShare })).toEqual({
        success: true,
      });
      await expectConvexError(() => resolve(bob, archivedShare), ErrorCode.SHARE_NOT_FOUND);
      await alice.asUser.action(api.project.unarchiveProject, { projectId });

      const downgradedShare = await publishNew();
      const carolShare = await publishNew(carol.email);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() - 8 * DAY_MS);
      await setPlan(t, alice.userId, "free");
      vi.useRealTimers();
      await expectConvexError(
        () => resolve(bob, downgradedShare),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await expectConvexError(() => refresh(downgradedShare), ErrorCode.PRO_PLAN_REQUIRED);

      expect(await bob.asUser.mutation(share.revoke, { shareId: downgradedShare })).toEqual({
        success: true,
      });
      expect(await alice.asUser.mutation(share.revoke, { shareId: carolShare })).toEqual({
        success: true,
      });
      await expectConvexError(
        () => alice.asUser.mutation(share.revoke, { shareId: carolShare }),
        ErrorCode.SHARE_NOT_FOUND,
      );
      expect(await rows()).toEqual([]);
    });
  });

  describe("lists", () => {
    test("show each side only its own shares, without key material", async () => {
      const shareId = await publishNew();
      const sent = await alice.asUser.query(share.list, { sent: true, cursor: null });
      const received = await bob.asUser.query(share.list, { sent: false, cursor: null });
      const expected = {
        id: shareId,
        project: expect.any(String),
        environment: "production",
        revision: 1,
        keyCount: 2,
      };
      expect(sent).toMatchObject({ items: [{ ...expected, otherParty: bob.email }], cursor: null });
      expect(received).toMatchObject({
        items: [{ ...expected, otherParty: alice.email }],
        cursor: null,
      });
      for (const list of [sent, received]) {
        expect(Object.keys(list.items[0]!).sort()).toEqual([
          "environment",
          "id",
          "keyCount",
          "otherParty",
          "project",
          "revision",
          "updatedAt",
        ]);
      }
      expect((await alice.asUser.query(share.list, { sent: false, cursor: null })).items).toEqual(
        [],
      );
      expect((await bob.asUser.query(share.list, { sent: true, cursor: null })).items).toEqual([]);
      expect((await carol.asUser.query(share.list, { sent: false, cursor: null })).items).toEqual(
        [],
      );
      expect((await carol.asUser.query(share.list, { sent: true, cursor: null })).items).toEqual(
        [],
      );

      await updateUser(bob, { emailVerified: false });
      const [hidden] = (await alice.asUser.query(share.list, { sent: true, cursor: null })).items;
      expect(hidden!.otherParty).toBeNull();
    });
  });

  describe("cleanup", () => {
    test("deleting the environment deletes its shares only", async () => {
      const productionShare = await publishNew();
      const stagingShare = await publishNew(bob.email, "staging");
      await alice.asUser.mutation(api.secret.deleteSecret, { secretId: secretIds.STAGING_TOKEN });
      await alice.asUser.mutation(api.environment.deleteEnvironment, { environmentId: staging });
      expect((await rows()).map((r) => r._id)).toEqual([productionShare]);
      await expectConvexError(() => resolve(bob, stagingShare), ErrorCode.SHARE_NOT_FOUND);
    });

    test("deleting either account deletes the shares it sent or received", async () => {
      vi.useFakeTimers();
      await publishNew();
      const carolShare = await publishNew(carol.email);

      expect(await bob.asUser.action(api.user.deleteAccount, {})).toEqual({ success: true });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await rows()).map((r) => r._id)).toEqual([carolShare]);

      expect(await alice.asUser.action(api.user.deleteAccount, {})).toEqual({ success: true });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await rows()).toEqual([]);
    });
  });
});
