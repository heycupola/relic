import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hashKey } from "../convex/lib/crypto";
import { ErrorCode } from "../convex/lib/errors";
import { stateOfConsumer } from "../convex/lib/usage";
import schema from "../convex/schema";
import {
  betterAuthModules,
  expectConvexError,
  getTestUsers,
  mockBilling,
  modules,
  setPlan,
  type TestUser,
} from "./setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2027, 0, 4, 12);
const MAC = { deviceId: "11111111-1111-4111-8111-111111111111", device: "cans-macbook" };
const FONO = { kind: "repository", repository: "heycupola/fono", ...MAC };
const YEP = { kind: "repository", repository: "heycupola/yep", ...MAC };

describe("usage", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser;
  let collaborator: TestUser;
  let stranger: TestUser;
  let projectId: Id<"project">;
  let environmentId: Id<"environment">;

  const at = (day: number) => vi.setSystemTime(START + day * DAY_MS);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at(0);
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [owner, collaborator, stranger] = (await getTestUsers(t, 3)) as [TestUser, TestUser, TestUser];
    await setPlan(t, owner.userId, "pro");
    const project = await owner.asUser.action(api.project.createProject, {
      encryptedProjectKey: "epk",
      name: "cupola",
    });
    projectId = (project as { projectId: Id<"project"> }).projectId;
    await owner.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: collaborator.email,
      encryptedProjectKey: "shared-project-key",
    });
    environmentId = (
      await owner.asUser.mutation(api.environment.createEnvironment, { projectId, name: "Staging" })
    ).id;
    await addSecrets("DATABASE_URL", "STRIPE_SECRET_KEY", "SENTRY_DSN");
  });

  afterEach(() => {
    vi.useRealTimers();
    mockBilling.reset();
  });

  const addSecrets = (...keys: string[]) =>
    owner.asUser.mutation(api.secret.updateSecretBulk, {
      environmentId,
      secrets: keys.map((key) => ({
        key,
        encryptedValue: "ciphertext",
        valueType: "string" as const,
        scope: key === "SENTRY_DSN" ? ("client" as const) : ("server" as const),
      })),
    });
  const read = (user: TestUser, args: Record<string, unknown> = {}) =>
    user.asUser.mutation(api.secret.exportSecrets, {
      projectId,
      environmentName: "staging",
      ...args,
    });
  const usage = (user = owner) => user.asUser.query(api.usage.getProjectUsage, { projectId });
  const plan = (consumerId: string, user = owner) =>
    user.asUser.query(api.usage.getRetirePlan, { consumerIds: [consumerId] });
  const unread = async () => (await usage()).keys.filter((key) => key.unread).map((key) => key.key);
  const usedBy = async (name: string) => {
    const { consumers, keys } = await usage();
    const consumer = consumers.find((c) => c.name === name)!;
    return keys
      .filter((key) => key.uses.some((use) => use.consumerId === consumer.id))
      .map((key) => key.key);
  };
  const idOf = async (name: string) =>
    (await usage()).consumers.find((consumer) => consumer.name === name)!.id;
  const count = (table: "consumer" | "consumerKeys" | "consumerDay") =>
    t.run(async (ctx) => (await ctx.db.query(table).collect()).length);

  async function serviceAccount(name: string) {
    const token = `rsk_${name}`;
    const id = await t.run(async (ctx) =>
      ctx.db.insert("serviceAccount", {
        projectId,
        name,
        publicKey: "pk",
        encryptedPrivateKey: "epk",
        salt: "salt",
        encryptedProjectKey: "epk",
        hashedToken: await hashKey(token),
        tokenPrefix: token.slice(0, 12),
        createdBy: owner.userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    const exportAs = (body: Record<string, unknown> = {}) =>
      t.fetch("/api/sa/secrets/export", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ environmentName: "staging", ...body }),
      });
    return { id, exportAs };
  }

  describe("the record", () => {
    test("keeps the names each app was given on each day", async () => {
      await read(owner, { consumer: FONO, keys: ["DATABASE_URL"] });
      await read(owner, { consumer: FONO, keys: ["DATABASE_URL"] });
      await read(owner, { consumer: FONO, keys: ["SENTRY_DSN"] });
      at(1);
      await read(owner, { consumer: FONO, keys: ["SENTRY_DSN"] });

      const { consumers, keys } = await usage(collaborator);
      expect(consumers).toHaveLength(1);
      expect(consumers[0]).toMatchObject({
        kind: "repository",
        name: "heycupola/fono",
        device: "cans-macbook",
        userEmail: owner.email,
        state: "active",
        confirmed: false,
        firstSeenAt: START,
        lastSeenAt: START + DAY_MS,
      });
      expect(keys.map((key) => [key.key, key.uses.length])).toEqual([
        ["DATABASE_URL", 1],
        ["SENTRY_DSN", 1],
        ["STRIPE_SECRET_KEY", 0],
      ]);
      const days = await owner.asUser.query(api.usage.listConsumerDays, {
        consumerId: consumers[0]!.id,
      });
      expect(days.map((day) => day.keys)).toEqual([["SENTRY_DSN"], ["DATABASE_URL", "SENTRY_DSN"]]);
      expect(await count("consumerDay")).toBe(2);
    });

    test("tells devices, repositories, agents and accounts apart", async () => {
      await read(owner, { consumer: FONO });
      await read(owner, { consumer: { ...FONO, kind: "agent" } });
      await read(owner, { consumer: YEP });
      await read(owner, {
        consumer: { ...FONO, deviceId: "22222222-2222-4222-8222-222222222222" },
      });
      await read(collaborator, { consumer: FONO });
      expect((await usage()).consumers).toHaveLength(5);
    });

    test("names an older client by its account only", async () => {
      await read(owner);
      const { consumers, olderClientSeenAt } = await usage();
      expect(consumers).toMatchObject([
        { kind: "unidentified", name: null, device: null, userEmail: owner.email },
      ]);
      expect(olderClientSeenAt).toBe(START);
    });

    test("knows a service account, Kubernetes and a repository in CI", async () => {
      const { id, exportAs } = await serviceAccount("deploy");
      for (const consumer of [
        undefined,
        { kind: "kubernetes" },
        { kind: "ci", repository: "heycupola/fono" },
        // A server can't pass for a repository on somebody's device.
        FONO,
      ]) {
        expect((await exportAs({ consumer })).status).toBe(200);
      }
      const { consumers, olderClientSeenAt } = await usage();
      expect(consumers.map((c) => [c.kind, c.name]).sort()).toEqual([
        ["ci", "heycupola/fono"],
        ["kubernetes", "deploy"],
        ["service", "deploy"],
      ]);
      expect(consumers.every((c) => c.serviceAccounts[0]?.id === id)).toBe(true);
      expect(olderClientSeenAt).toBeNull();
    });

    test("leaves out looks at a value, scans, dry runs and keys outside the scope", async () => {
      await read(owner, { consumer: { kind: "inspect" } });
      await read(owner, { consumer: FONO, push: { target: "vercel", dryRun: true } });
      expect((await usage()).consumers).toEqual([]);

      await read(owner, { consumer: { ...FONO, scope: "client" } });
      expect(await usedBy("heycupola/fono")).toEqual(["SENTRY_DSN"]);
    });

    test("takes a run from the local cache, with the names that exist", async () => {
      const report = (user: TestUser, keys: string[]) =>
        user.asUser.mutation(api.usage.recordCachedRead, {
          projectId,
          environmentId,
          keys,
          consumer: FONO,
        });
      expect(await report(owner, ["DATABASE_URL", "postgres://fake:4821@db"])).toEqual({
        recorded: true,
      });
      expect(await report(owner, ["NOT_A_KEY"])).toEqual({ recorded: false });
      expect(await usedBy("heycupola/fono")).toEqual(["DATABASE_URL"]);
      await expectConvexError(
        () => report(stranger, ["DATABASE_URL"]),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });

    test("never stores a value, a path or free text", async () => {
      const marked = "MARKED_4821";
      const { exportAs } = await serviceAccount("deploy");
      for (const consumer of [
        { ...FONO, repository: `https://user:${marked}@github.com/heycupola/fono` },
        { ...FONO, repository: `/Users/can/${marked}` },
        { ...FONO, device: `postgres://fake:${marked}@localhost/fono` },
        { ...FONO, deviceId: marked },
        { ...FONO, kind: marked },
        { ...FONO, scope: marked },
        { kind: "ci", repository: `npm start --token=${marked}` },
      ]) {
        await read(owner, { consumer });
        await exportAs({ consumer });
      }
      const stored = await t.run(async (ctx) =>
        JSON.stringify([
          await ctx.db.query("consumer").collect(),
          await ctx.db.query("consumerKeys").collect(),
          await ctx.db.query("consumerDay").collect(),
          await ctx.db.query("actionLog").collect(),
        ]),
      );
      expect(stored).toContain("heycupola/fono");
      expect(stored).not.toContain(marked);
      expect(stored).not.toContain("ciphertext");
    });

    test("is for people with access to the project", async () => {
      await read(owner, { consumer: FONO });
      const consumerId = await idOf("heycupola/fono");
      for (const attempt of [
        () => usage(stranger),
        () => plan(consumerId, stranger),
        () => stranger.asUser.query(api.usage.listConsumerDays, { consumerId }),
      ]) {
        await expectConvexError(attempt, ErrorCode.INSUFFICIENT_PERMISSION);
      }
    });
  });

  describe("turning it off", () => {
    const setRecording = (user: TestUser, enabled: boolean, deleteRecords?: boolean) =>
      user.asUser.mutation(api.usage.setUsageRecording, { projectId, enabled, deleteRecords });

    test("stops new and old clients, and starts again without a claim about the gap", async () => {
      await read(owner, { consumer: FONO });
      await setRecording(owner, false);
      at(1);
      const { exportAs } = await serviceAccount("deploy");
      await read(owner);
      await read(owner, { consumer: YEP });
      await exportAs();
      await exportAs({ push: { target: "vercel", destination: "fono" } });
      const report = await owner.asUser.mutation(api.usage.recordCachedRead, {
        projectId,
        environmentId,
        keys: ["DATABASE_URL"],
        consumer: YEP,
      });
      expect(report).toEqual({ recorded: false });

      const off = await usage();
      expect(off.consumers.map((c) => [c.name, c.lastSeenAt])).toEqual([["heycupola/fono", START]]);
      expect(off.recording.enabled).toBe(false);
      expect(off.unread.readyAt).toBeNull();

      at(70);
      expect(await unread()).toEqual([]);
      await setRecording(owner, true);
      const on = await usage();
      expect(on.recording).toMatchObject({ enabled: true, since: START + 70 * DAY_MS });
      expect(on.keys.some((key) => key.unread)).toBe(false);
    });

    test("only the owner decides, and can delete what was recorded", async () => {
      await read(owner, { consumer: FONO });
      await expectConvexError(
        () => setRecording(collaborator, false),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
      await setRecording(owner, false, true);
      await t.mutation(internal.usage._deleteWorkspaceUsage, { ownerId: owner.userId });
      expect([
        await count("consumer"),
        await count("consumerKeys"),
        await count("consumerDay"),
      ]).toEqual([0, 0, 0]);
    });

    test("a project that moves keeps the gap of its old workspace", async () => {
      await read(owner, { consumer: FONO });
      await t.run((ctx) => ctx.db.patch(projectId, { usageSince: START + 40 * DAY_MS }));
      at(70);
      const { recording, keys } = await usage();
      expect(recording.since).toBe(START + 40 * DAY_MS);
      expect(keys.some((key) => key.unread)).toBe(false);
    });
  });

  describe("unread keys", () => {
    test("says nothing before the record covers 60 days", async () => {
      await read(owner, { consumer: FONO, keys: ["DATABASE_URL"] });
      at(59);
      expect(await unread()).toEqual([]);
      expect((await usage()).unread.readyAt).toBe(START + 60 * DAY_MS);
      at(61);
      expect(await unread()).toEqual(["DATABASE_URL", "SENTRY_DSN", "STRIPE_SECRET_KEY"]);
      await read(owner, { consumer: FONO, keys: ["DATABASE_URL"] });
      await addSecrets("NEW_KEY");
      expect(await unread()).toEqual(["SENTRY_DSN", "STRIPE_SECRET_KEY"]);
    });

    test("a key that was pushed to a platform is in use there", async () => {
      const push = { target: "vercel", destination: "fono" };
      await read(owner, { keys: ["DATABASE_URL"], push });
      at(90);
      const { consumers } = await usage();
      expect(consumers).toMatchObject([
        { kind: "platform", name: "vercel: fono", state: "active" },
      ]);
      expect(await unread()).toEqual(["SENTRY_DSN", "STRIPE_SECRET_KEY"]);
      await owner.asUser.mutation(api.usage.retireConsumer, {
        consumerIds: [consumers[0]!.id],
        serviceAccountIds: [],
      });
      expect(await unread()).toContain("DATABASE_URL");
    });

    test("a renamed key keeps its use", async () => {
      await read(owner, { consumer: FONO });
      at(50);
      await read(owner, { consumer: FONO });
      const secret = (await usage()).keys.find((key) => key.key === "DATABASE_URL")!;
      await owner.asUser.mutation(api.secret.updateSecret, {
        secretId: secret.secretId,
        updates: { key: "POSTGRES_URL", valueType: "string" },
      });
      at(61);
      expect(await unread()).toEqual([]);
      expect(await usedBy("heycupola/fono")).toContain("POSTGRES_URL");
    });
  });

  describe("states", () => {
    const confirm = (consumerId: string, state: "active" | "quiet" | null, user = owner) =>
      user.asUser.mutation(api.usage.confirmConsumerState, { consumerIds: [consumerId], state });
    const state = async () => {
      const [consumer] = (await usage()).consumers;
      return [consumer!.state, consumer!.confirmed];
    };

    test("suggests, until a person confirms or the record speaks against it", async () => {
      await read(owner, { consumer: FONO });
      const id = await idOf("heycupola/fono");
      at(30);
      expect(await state()).toEqual(["quiet", false]);
      await confirm(id, "active");
      expect(await state()).toEqual(["active", true]);
      at(60);
      expect(await state()).toEqual(["quiet", false]);
      await confirm(id, "quiet");
      expect(await state()).toEqual(["quiet", true]);
      // On the same day, and still it counts.
      vi.setSystemTime(START + 60 * DAY_MS + 1000);
      await read(owner, { consumer: FONO });
      expect(await state()).toEqual(["active", false]);
    });

    test("a reader can't confirm", async () => {
      await read(owner, { consumer: FONO });
      const id = await idOf("heycupola/fono");
      await expectConvexError(
        () => confirm(id, "quiet", collaborator),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });

    test("a platform never goes quiet by itself", () => {
      expect(stateOfConsumer({ kind: "platform", lastSeenAt: 0 }, 400 * DAY_MS).state).toBe(
        "active",
      );
    });
  });

  describe("retiring an app", () => {
    const retire = (
      consumerId: string,
      serviceAccountIds: Id<"serviceAccount">[] = [],
      rest = {},
    ) =>
      owner.asUser.mutation(api.usage.retireConsumer, {
        consumerIds: [consumerId],
        serviceAccountIds,
        ...rest,
      });

    test("says which keys another app also used, and when", async () => {
      await read(owner, { consumer: YEP, keys: ["SENTRY_DSN"] });
      at(40);
      await read(owner, { consumer: FONO });
      await read(owner, { consumer: YEP, keys: ["DATABASE_URL"] });
      at(70);
      const { keys, isRecordComplete } = await plan(await idOf("heycupola/fono"));
      expect(isRecordComplete).toBe(true);
      expect(
        keys.map((key) => [key.key, key.onlyHere, key.alsoUsedBy.map((other) => other.name)]),
      ).toEqual([
        // 70 days ago is over the limit, and still shown.
        ["SENTRY_DSN", true, ["heycupola/yep"]],
        ["STRIPE_SECRET_KEY", true, []],
        ["DATABASE_URL", false, ["heycupola/yep"]],
      ]);
    });

    test("doesn't call a short record complete", async () => {
      await read(owner, { consumer: FONO });
      await read(collaborator);
      expect(await plan(await idOf("heycupola/fono"))).toMatchObject({
        isRecordComplete: false,
        recordingSince: START,
        olderClientSeenAt: START,
      });
    });

    test("revokes the service account, then follows the rotation of its keys", async () => {
      const { id, exportAs } = await serviceAccount("deploy");
      await exportAs({ consumer: { kind: "ci", repository: "heycupola/fono" } });
      const consumerId = await idOf("heycupola/fono");
      at(1);
      expect(await retire(consumerId, [id])).toEqual({
        retiredAt: START + DAY_MS,
        revoked: ["deploy"],
        previewsDeleted: [],
      });
      expect((await exportAs()).status).toBe(401);

      const before = await plan(consumerId);
      expect(before.serviceAccounts).toEqual([]);
      expect(before.keys.map((key) => key.status)).toEqual(["open", "open", "open"]);
      at(2);
      const secretId = (key: string) => before.keys.find((entry) => entry.key === key)!.secretId;
      await owner.asUser.mutation(api.secret.updateSecret, {
        secretId: secretId("DATABASE_URL"),
        updates: { encryptedValue: "new ciphertext", valueType: "string" },
      });
      await owner.asUser.mutation(api.secret.deleteSecret, { secretId: secretId("SENTRY_DSN") });
      const status = async () =>
        Object.fromEntries((await plan(consumerId)).keys.map((key) => [key.key, key.status]));
      const expected = {
        DATABASE_URL: "rotated",
        SENTRY_DSN: "deleted",
        STRIPE_SECRET_KEY: "open",
      };
      expect(await status()).toEqual(expected);
      // Opening the flow again keeps the progress.
      await retire(consumerId);
      expect(await status()).toEqual(expected);

      const actions = await t.run(async (ctx) =>
        (await ctx.db.query("actionLog").collect()).map((log) => log.action),
      );
      expect(actions).toContain("app.retired");
      expect(actions).toContain("serviceaccount.revoked");
    });

    test("doesn't stop another app on the same service account without a yes", async () => {
      const { id, exportAs } = await serviceAccount("deploy");
      await exportAs({ consumer: { kind: "ci", repository: "heycupola/fono" } });
      await exportAs({ consumer: { kind: "ci", repository: "heycupola/yep" } });
      const consumerId = await idOf("heycupola/fono");
      expect((await plan(consumerId)).serviceAccounts).toMatchObject([
        { name: "deploy", alsoUsedBy: [{ name: "heycupola/yep" }] },
      ]);
      await expectConvexError(
        () => retire(consumerId, [id]),
        ErrorCode.INVALID_RESOURCE_STATE,
        "Another app",
        { reviewChanged: true },
      );
      expect((await exportAs()).status).toBe(200);
      expect((await retire(consumerId, [id], { allowShared: true })).revoked).toEqual(["deploy"]);
    });

    test("retires every place of an app together", async () => {
      const { id, exportAs } = await serviceAccount("deploy");
      await read(owner, { consumer: FONO });
      await exportAs({ consumer: { kind: "ci", repository: "heycupola/fono" } });
      const consumerIds = (await usage()).consumers.map((consumer) => consumer.id);
      expect((await plan(consumerIds[0]!)).keys.some((key) => key.onlyHere)).toBe(false);
      const both = await owner.asUser.query(api.usage.getRetirePlan, { consumerIds });
      expect(both.keys.every((key) => key.onlyHere)).toBe(true);
      expect(both.serviceAccounts).toMatchObject([{ name: "deploy", alsoUsedBy: [] }]);
      await owner.asUser.mutation(api.usage.retireConsumer, {
        consumerIds,
        serviceAccountIds: [id],
      });
      expect((await usage()).consumers.map((consumer) => consumer.state)).toEqual([
        "retired",
        "retired",
      ]);
      await expectConvexError(
        () => owner.asUser.query(api.usage.getRetirePlan, { consumerIds: [] }),
        ErrorCode.INVALID_ARGUMENTS,
      );
    });

    test("refuses an account that this app didn't use", async () => {
      await read(owner, { consumer: FONO });
      const { id } = await serviceAccount("other");
      const consumerId = await idOf("heycupola/fono");
      await expectConvexError(() => retire(consumerId, [id]), ErrorCode.INVALID_RESOURCE_STATE);
      expect((await usage()).consumers[0]!.state).toBe("active");
    });

    test("shows an app that reads keys after it was retired", async () => {
      await read(owner, { consumer: FONO });
      const consumerId = await idOf("heycupola/fono");
      await retire(consumerId);
      vi.setSystemTime(START + 1000);
      await read(owner, { consumer: FONO });
      expect((await usage()).consumers[0]).toMatchObject({
        state: "retired",
        usedAfterRetirement: true,
      });
      // It has read the values of today too, so they count from now.
      vi.setSystemTime(START + 2000);
      expect((await retire(consumerId)).retiredAt).toBe(START + 2000);
    });

    test("only someone who manages the project can retire or bring back", async () => {
      await read(owner, { consumer: FONO });
      const consumerId = await idOf("heycupola/fono");
      expect((await plan(consumerId, collaborator)).canRetire).toBe(false);
      await expectConvexError(
        () =>
          collaborator.asUser.mutation(api.usage.retireConsumer, {
            consumerIds: [consumerId],
            serviceAccountIds: [],
          }),
        ErrorCode.INSUFFICIENT_PERMISSION,
      );
    });

    test("deletes the preview of a retired preview app", async () => {
      await owner.asUser.mutation(api.environment.createEnvironment, { projectId, name: "dev" });
      const dev = (
        await owner.asUser.query(api.environment.getProjectEnvironments, { projectId })
      ).find((environment) => environment.name === "dev" || environment.name === "development")!;
      await owner.asUser.mutation(api.secret.updateSecretBulk, {
        environmentId: dev.id,
        secrets: [{ key: "API_URL", encryptedValue: "ciphertext", valueType: "string" }],
      });
      await owner.asUser.mutation(api.preview.create, {
        projectId,
        name: "pr-12",
        sourceEnvironment: dev.name,
        keys: ["API_URL"],
        ttlMs: DAY_MS,
      });
      await owner.asUser.mutation(api.preview.resolve, { projectId, name: "pr-12" });
      const consumerId = await idOf("pr-12");
      expect(await plan(consumerId)).toMatchObject({ previews: ["pr-12"] });
      expect((await retire(consumerId)).previewsDeleted).toEqual(["pr-12"]);
      expect(await owner.asUser.query(api.preview.list, { projectId })).toEqual([]);
    });
  });

  describe("deletion", () => {
    test("drops days after 90 days and apps after 400", async () => {
      await read(owner, { consumer: FONO });
      await read(owner, { push: { target: "vercel", destination: "fono" } });
      at(91);
      await t.mutation(internal.usage._purge, {});
      expect([await count("consumerDay"), await count("consumer")]).toEqual([0, 2]);
      at(401);
      await t.mutation(internal.usage._purge, {});
      expect((await usage()).consumers.map((c) => c.kind)).toEqual(["platform"]);
      expect(await count("consumerKeys")).toBe(1);
    });

    test("goes with the account", async () => {
      await read(collaborator, { consumer: FONO });
      await read(owner, { consumer: FONO });
      const cascade = async (user: TestUser) => {
        await t.mutation(internal.user._cascadeDeleteUserData, {
          userId: user.userId,
          anonymousId: "anonymous",
          email: user.email,
          userName: "Can",
          reason: "user_request",
          hadProPlan: false,
        });
        // It schedules itself again after each share.
        for (let i = 0; i < 5; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          await t.finishInProgressScheduledFunctions();
        }
      };
      await cascade(collaborator);
      expect(await count("consumer")).toBe(1);
      await cascade(owner);
      expect([
        await count("consumer"),
        await count("consumerKeys"),
        await count("consumerDay"),
      ]).toEqual([0, 0, 0]);
    });
  });
});
