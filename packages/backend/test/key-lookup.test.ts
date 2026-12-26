import { createProjectKey } from "@repo/crypto";
import { ConvexError } from "convex/values";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { ErrorCode } from "../convex/lib/errors";
import { PLANS } from "../convex/lib/plans";
import schema from "../convex/schema";
import {
  betterAuthModules,
  createTestUser,
  expectConvexError,
  mockBilling,
  modules,
  setPlan,
  type TestUser,
} from "./setup";

const UNKNOWN = "nobody@lookup.test";
const NOT_FOUND = (email: string) =>
  `No account that you can share with has this email. Its owner first has to run \`relic member allow ${email}\`.`;

describe("finding an account by email", () => {
  let t: TestConvex<typeof schema>;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let keyless: TestUser;
  let projectId: Id<"project">;

  /** An account that nobody has allowed and that has allowed nobody. */
  const createUser = (name: string, hasKeys = true) =>
    createTestUser(t, { hasKeys, email: `${name}@lookup.test` });

  async function createProject(owner: TestUser): Promise<Id<"project">> {
    await setPlan(t, owner.userId, "pro");
    const { encryptedProjectKey } = await createProjectKey(owner.publicKey!);
    const result = await owner.asUser.action(api.project.createProject, {
      name: "app",
      encryptedProjectKey,
    });
    if (result.status !== "success" || !result.projectId) throw new Error(result.message);
    const id = result.projectId as Id<"project">;
    const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
      projectId: id,
      name: "production",
    });
    await owner.asUser.mutation(api.secret.createSecret, {
      environmentId,
      key: "API_URL",
      encryptedValue: "ciphertext",
      valueType: "string",
    });
    return id;
  }

  async function createOrganization(...members: TestUser[]) {
    await t.run(async (ctx) => {
      const create = (model: string, data: Record<string, unknown>) =>
        ctx.runMutation(components.betterAuth.adapter.create, {
          input: { model, data: { ...data, createdAt: Date.now() } } as never,
        });
      const organization = await create("organization", { name: "Acme", slug: "acme" });
      const organizationId = String((organization as { _id: string })._id);
      for (const { userId } of members) {
        await create("member", { organizationId, userId, role: "member" });
      }
    });
  }

  const setUser = (user: TestUser, update: Record<string, unknown>) =>
    t.run((ctx) =>
      ctx.runMutation(components.betterAuth.adapter.updateOne, {
        input: { model: "user", where: [{ field: "_id", value: user.userId }], update },
      }),
    );

  const lookup = (caller: TestUser, email: string) =>
    caller.asUser.query(api.user.getUserPublicKeyByEmail, { email });
  const share = (caller: TestUser, email: string, project = projectId) =>
    caller.asUser.action(api.projectShare.shareProject, {
      projectId: project,
      userEmail: email,
      encryptedProjectKey: "wrapped",
    });
  const review = (caller: TestUser, email: string, project = projectId) =>
    caller.asUser.mutation(api.environmentShare.review, {
      target: { projectId: project, environment: "production", email },
    });
  const allow = (user: TestUser, email: string) =>
    user.asUser.mutation(api.user.allowKeyLookup, { email });

  async function refusal(call: Promise<unknown>): Promise<unknown> {
    const error = await call.then(
      (value) => {
        throw new Error(`Expected a refusal, got ${JSON.stringify(value)}`);
      },
      (err: unknown) => err,
    );
    if (!(error instanceof ConvexError)) throw error;
    return typeof error.data === "string" ? JSON.parse(error.data) : error.data;
  }

  /** The whole answer of each call, so that any difference between two emails shows. */
  const answers = async (caller: TestUser, email: string, project = projectId) => ({
    lookup: await lookup(caller, email),
    share: await refusal(share(caller, email, project)),
    review: await refusal(review(caller, email, project)),
  });

  const nobody = (caller: TestUser) => ({
    lookup: null,
    share: expect.objectContaining({
      code: ErrorCode.USER_NOT_FOUND,
      message: NOT_FOUND(caller.email),
    }),
    review: expect.objectContaining({
      code: ErrorCode.INVALID_RESOURCE_STATE,
      message: NOT_FOUND(caller.email),
    }),
  });

  const written = () =>
    t.run(async (ctx) => ({
      shares: await ctx.db.query("projectShare").collect(),
      environmentShares: await ctx.db.query("environmentShare").collect(),
      logs: (await ctx.db.query("actionLog").collect()).filter(
        (log) => log.action === "share.added",
      ),
    }));

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [alice, bob, carol, keyless] = await Promise.all([
      createUser("alice"),
      createUser("bob"),
      createUser("carol"),
      createUser("keyless", false),
    ]);
    projectId = await createProject(alice);
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  test("an unknown email, an account without keys and one that hasn't allowed the caller are the same", async () => {
    const unknown = await answers(alice, UNKNOWN);
    expect(unknown).toEqual(nobody(alice));
    expect(await answers(alice, keyless.email)).toEqual(unknown);
    expect(await answers(alice, bob.email)).toEqual(unknown);

    // Allowing the caller doesn't show an account that has no keys, and tells its owner so.
    expect(await allow(keyless, alice.email)).toEqual({ email: alice.email, hasKeys: false });
    expect(await answers(alice, keyless.email)).toEqual(unknown);
    expect(await written()).toEqual({ shares: [], environmentShares: [], logs: [] });
  });

  test("a share that would cost money doesn't tell them apart either", async () => {
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < PLANS.legacyPro.includedSharesPerProject; i++) {
        await ctx.db.insert("projectShare", {
          projectId,
          userId: `member-${i}`,
          encryptedProjectKey: "wrapped",
          sharedBy: alice.userId,
          sharedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    });
    const unknown = await refusal(share(alice, UNKNOWN));
    expect(await refusal(share(alice, keyless.email))).toEqual(unknown);
    expect(await refusal(share(alice, bob.email))).toEqual(unknown);

    await allow(bob, alice.email);
    expect(await share(alice, bob.email)).toMatchObject({ requiresConfirmation: true });
  });

  test("a publication with a made-up recipient is refused like the review", async () => {
    await allow(carol, alice.email);
    const { descriptor } = await review(alice, carol.email);
    const publish = (recipientId: string) =>
      alice.asUser.mutation(api.environmentShare.publish, {
        descriptor: { ...descriptor, recipientId },
        wrappedKey: `${"A".repeat(342)}==`,
        ciphertext: "A".repeat(40),
      });
    const unknown = await refusal(publish("made-up"));
    expect(unknown).toEqual(nobody(alice).review);
    expect(await refusal(publish(keyless.userId))).toEqual(unknown);
    expect(await refusal(publish(bob.userId))).toEqual(unknown);
    expect((await written()).environmentShares).toEqual([]);

    await publish(carol.userId);
    expect((await written()).environmentShares).toHaveLength(1);
  });

  test("an account that allowed the caller is found by that caller only", async () => {
    const carolProject = await createProject(carol);
    const before = await answers(carol, bob.email, carolProject);
    // Typed with capitals and spaces, and stored in lowercase.
    expect(await allow(bob, "  Alice@Lookup.TEST ")).toEqual({
      email: alice.email,
      hasKeys: true,
    });

    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });
    expect((await review(alice, bob.email)).recipientPublicKey).toBe(bob.publicKey);
    expect(await share(alice, bob.email)).toMatchObject({ success: true });

    expect(before).toEqual(nobody(carol));
    expect(await answers(carol, bob.email, carolProject)).toEqual(before);
  });

  test("allowing someone lets them find the account, not the other way round", async () => {
    await setPlan(t, bob.userId, "pro");
    await allow(bob, alice.email);
    expect(await lookup(bob, alice.email)).toBeNull();
  });

  test("members of one organization find each other", async () => {
    await createOrganization(alice, bob);
    await setPlan(t, bob.userId, "pro");
    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });
    expect(await lookup(bob, alice.email)).toEqual({ publicKey: alice.publicKey });
    expect((await review(alice, bob.email)).recipientPublicKey).toBe(bob.publicKey);
    expect(await share(alice, bob.email)).toMatchObject({ success: true });
    expect(await lookup(alice, carol.email)).toBeNull();
  });

  test("an owner and an active member of their project find each other until the share is revoked", async () => {
    await setPlan(t, bob.userId, "pro");
    await setPlan(t, carol.userId, "pro");
    for (const member of [bob, carol]) await allow(member, alice.email);
    const shared = await share(alice, bob.email);
    if (!shared.success) throw new Error(shared.message);
    expect(await share(alice, carol.email)).toMatchObject({ success: true });
    for (const member of [bob, carol]) {
      await member.asUser.mutation(api.user.disallowKeyLookup, { email: alice.email });
    }

    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });
    expect(await lookup(bob, alice.email)).toEqual({ publicKey: alice.publicKey });
    // Two members of one project don't see each other.
    expect(await lookup(bob, carol.email)).toBeNull();

    // An archived project doesn't hide its owner and a member from each other.
    await t.run((ctx) => ctx.db.patch(projectId, { isArchived: true }));
    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });
    expect(await lookup(bob, alice.email)).toEqual({ publicKey: alice.publicKey });
    await t.run((ctx) => ctx.db.patch(projectId, { isArchived: false }));

    await alice.asUser.action(api.projectShare.revokeShare, { shareId: shared.shareId });
    expect(await lookup(alice, bob.email)).toBeNull();
    expect(await lookup(bob, alice.email)).toBeNull();
    expect(await answers(alice, bob.email)).toEqual(nobody(alice));
  });

  test("a caller whose email is not verified is not matched by a row for it", async () => {
    await allow(bob, alice.email);
    await setUser(alice, { emailVerified: false });
    expect(await answers(alice, bob.email)).toEqual(nobody(alice));
    await setUser(alice, { emailVerified: true });
    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });
  });

  test("the caller still finds their own account", async () => {
    expect(await lookup(alice, alice.email)).toEqual({ publicKey: alice.publicKey });
    await expectConvexError(
      () => share(alice, alice.email),
      ErrorCode.INVALID_OPERATION,
      "yourself",
    );
  });

  test("disallowing closes the lookup again", async () => {
    await allow(bob, alice.email);
    const disallow = (user: TestUser) =>
      user.asUser.mutation(api.user.disallowKeyLookup, { email: " ALICE@lookup.test" });
    // Another account's row is not touched.
    expect(await disallow(carol)).toEqual({ removed: false });
    expect(await lookup(alice, bob.email)).toEqual({ publicKey: bob.publicKey });

    expect(await disallow(bob)).toEqual({ removed: true });
    expect(await answers(alice, bob.email)).toEqual(nobody(alice));
    expect(await disallow(bob)).toEqual({ removed: false });
  });

  test("the list shows the caller's own rows, newest first and once each", async () => {
    await allow(bob, alice.email);
    // No account has this email, and the answer is the same.
    expect(await allow(bob, UNKNOWN)).toEqual({ email: UNKNOWN, hasKeys: true });
    await allow(bob, alice.email);
    await allow(carol, bob.email);
    expect(await bob.asUser.query(api.user.listAllowedKeyLookups, {})).toEqual([
      { email: UNKNOWN, allowedAt: expect.any(Number) },
      { email: alice.email, allowedAt: expect.any(Number) },
    ]);
    expect(await alice.asUser.query(api.user.listAllowedKeyLookups, {})).toEqual([]);
  });

  test("a malformed email and the caller's own are refused", async () => {
    for (const email of ["", "bob", "bob@", "bob@lookup", `${"b".repeat(320)}@lookup.test`]) {
      await expectConvexError(
        () => allow(bob, email),
        ErrorCode.INVALID_ARGUMENTS,
        "Invalid email address format",
      );
    }
    await expectConvexError(
      () => allow(bob, "Bob@lookup.test"),
      ErrorCode.INVALID_ARGUMENTS,
      "your own email",
    );
    expect(await bob.asUser.query(api.user.listAllowedKeyLookups, {})).toEqual([]);
  });

  test("an account can allow 100 emails", async () => {
    await allow(bob, "person0@lookup.test");
    await t.run(async (ctx) => {
      for (let i = 1; i < 99; i++) {
        await ctx.db.insert("allowedKeyLookup", {
          userId: bob.userId,
          email: `person${i}@lookup.test`,
          createdAt: Date.now(),
        });
      }
    });
    await allow(bob, "person99@lookup.test");
    await expectConvexError(
      () => allow(bob, alice.email),
      ErrorCode.RATE_LIMIT_EXCEEDED,
      "at most 100",
      { limit: 100 },
    );
    // One that is already there is not a new one.
    expect(await allow(bob, "person0@lookup.test")).toMatchObject({
      email: "person0@lookup.test",
    });
    await bob.asUser.mutation(api.user.disallowKeyLookup, { email: "person0@lookup.test" });
    expect(await allow(bob, alice.email)).toMatchObject({ email: alice.email });
  });

  test("deleting the account removes its rows", async () => {
    vi.useFakeTimers();
    await allow(bob, alice.email);
    await allow(bob, UNKNOWN);
    await allow(carol, bob.email);
    expect(await bob.asUser.action(api.user.deleteAccount, {})).toEqual({ success: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await t.run((ctx) => ctx.db.query("allowedKeyLookup").collect());
    expect(rows.map((row) => row.userId)).toEqual([carol.userId]);
  });
});
