import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";

import { GRACE_PERIOD_MS, PRO_YEARLY_PLAN_ID } from "../convex/lib/plans";
import { EmailKind } from "../convex/lib/types";
import schema from "../convex/schema";
import {
  betterAuthModules,
  createTestUser,
  listEmails,
  mockBilling,
  modules,
  type TestUser,
} from "./setup";

const DAY_MS = 24 * 60 * 60 * 1000;

let t: TestConvex<typeof schema>;
let user: TestUser;

const remind = () => t.action(internal.reminders._sendAll, {});
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const emailsOf = async (kind: EmailKind) =>
  (await listEmails(t)).filter(({ data }) => data.kind === kind);

const updateUser = (update: Record<string, unknown>) =>
  t.run((ctx) =>
    ctx.runMutation(components.betterAuth.adapter.updateOne, {
      input: { model: "user", where: [{ field: "_id", value: user.userId }], update },
    }),
  );

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  t = convexTest(schema, modules);
  const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
  t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
  user = await createTestUser(t, { hasKeys: false });
});

afterEach(() => {
  mockBilling.reset();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("trials", () => {
  const startTrial = async (subscription: { isProCancelled?: boolean } = {}) => {
    const trialEndsAt = Date.now() + 7 * DAY_MS;
    mockBilling.setPro(user.userId, true, {
      planId: PRO_YEARLY_PLAN_ID,
      trialEndsAt,
      ...subscription,
    });
    await t.mutation(internal.billing._applyPlan, {
      userId: user.userId,
      hasPro: true,
      planId: PRO_YEARLY_PLAN_ID,
      trialEndsAt,
    });
    return trialEndsAt;
  };

  test("are announced once, two days before the first charge", async () => {
    const endsAt = await startTrial();
    await remind();
    expect(await emailsOf(EmailKind.TrialEnding)).toEqual([]);

    pass(5.5 * DAY_MS);
    await remind();
    await remind();
    expect(await emailsOf(EmailKind.TrialEnding)).toMatchObject([
      { to: user.email, data: { endsAt, priceUsd: 120, interval: "year" } },
    ]);
  });

  test("that were cancelled aren't charged, so nothing is announced", async () => {
    await startTrial({ isProCancelled: true });
    pass(5.5 * DAY_MS);
    await remind();
    expect(await emailsOf(EmailKind.TrialEnding)).toEqual([]);
  });
});

test("the end of a grace period is announced once, two days before", async () => {
  await updateUser({ hasPro: false, planDowngradedAt: Date.now() });
  await remind();
  expect(await emailsOf(EmailKind.GracePeriodEnding)).toEqual([]);

  pass(GRACE_PERIOD_MS - 1.5 * DAY_MS);
  await remind();
  await remind();
  expect(await emailsOf(EmailKind.GracePeriodEnding)).toMatchObject([{ to: user.email }]);
});

test("credentials that end within a week share one email", async () => {
  const createdAt = Date.now();
  const addKey = (name: string, days: number, more: { revokedAt?: number } = {}) =>
    t.run((ctx) =>
      ctx.db.insert("apiKey", {
        userId: user.userId,
        name,
        prefix: "relic_x",
        hashedKey: name,
        scopes: ["secrets.read"],
        createdAt,
        expiresAt: createdAt + days * DAY_MS,
        ...more,
      }),
    );
  await addKey("later", 34);
  await addKey("sooner", 32);
  await addKey("revoked", 32, { revokedAt: createdAt });
  await addKey("far", 90);
  pass(29 * DAY_MS);
  await addKey("far", 200);
  await remind();
  await remind();

  const emails = await emailsOf(EmailKind.CredentialsExpiring);
  expect(emails).toMatchObject([
    { to: user.email, data: { credentials: [{ name: "sooner" }, { name: "later" }] } },
  ]);
});

test("a key that was made for a few days gets no reminder", async () => {
  const createdAt = Date.now();
  await t.run((ctx) =>
    ctx.db.insert("apiKey", {
      userId: user.userId,
      name: "short",
      prefix: "relic_x",
      hashedKey: "short",
      scopes: ["secrets.read"],
      createdAt,
      expiresAt: createdAt + 5 * DAY_MS,
    }),
  );
  await remind();
  expect(await emailsOf(EmailKind.CredentialsExpiring)).toEqual([]);
});

describe("setup", () => {
  test("is brought up once, after three days without keys", async () => {
    await remind();
    expect(await emailsOf(EmailKind.SetupReminder)).toEqual([]);
    pass(3.5 * DAY_MS);
    await remind();
    pass(DAY_MS);
    await remind();
    expect(await emailsOf(EmailKind.SetupReminder)).toMatchObject([{ to: user.email }]);
  });

  test("isn't brought up with people who have keys, are deactivated, or joined long ago", async () => {
    pass(3.5 * DAY_MS);
    await updateUser({ publicKey: "key" });
    await remind();
    await updateUser({ publicKey: null, banned: true });
    await remind();
    await updateUser({ banned: false });
    pass(30 * DAY_MS);
    await remind();
    expect(await emailsOf(EmailKind.SetupReminder)).toEqual([]);
  });
});

describe("a recovery code", () => {
  const makeKeys = () =>
    user.asUser.mutation(api.userKey.storeUserKeys, {
      publicKey: "public",
      encryptedPrivateKey: "encrypted",
      salt: "salt",
    });
  const reminderJobs = async () =>
    (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((job) =>
      job.name.includes("_remindRecovery"),
    );
  const remindRecovery = () =>
    t.mutation(internal.reminders._remindRecovery, { userId: user.userId });
  const addCopy = (kind: "recovery_code" | "passkey") =>
    t.run((ctx) =>
      ctx.db.insert("unlockMethod", {
        userId: user.userId,
        kind,
        publicKey: "public",
        salt: "synthetic",
        wrappedPrivateKey: "synthetic",
        createdAt: Date.now(),
      }),
    );

  test("is brought up once, five days after the first keys", async () => {
    const now = Date.now();
    await makeKeys();
    expect(await reminderJobs()).toMatchObject([
      { scheduledTime: now + 5 * DAY_MS, args: [{ userId: user.userId }] },
    ]);
    await remindRecovery();
    await remindRecovery();
    expect(await emailsOf(EmailKind.RecoveryReminder)).toMatchObject([{ to: user.email }]);
  });

  test("isn't brought up with accounts that had keys before, by any daily run", async () => {
    await updateUser({ publicKey: "public", keysUpdatedAt: Date.now() });
    for (let day = 0; day < 10; day++) {
      await remind();
      pass(DAY_MS);
    }
    expect(await emailsOf(EmailKind.RecoveryReminder)).toEqual([]);
    await user.asUser.mutation(api.userKey.updatePassword, {
      newEncryptedPrivateKey: "encrypted",
      newSalt: "salt",
    });
    expect(await reminderJobs()).toEqual([]);
  });

  test.each(["recovery_code", "passkey"] as const)(
    "isn't brought up with someone who has a %s copy",
    async (kind) => {
      await makeKeys();
      await addCopy(kind);
      await remindRecovery();
      expect(await emailsOf(EmailKind.RecoveryReminder)).toEqual([]);
    },
  );

  test("isn't brought up with deactivated or deleted accounts", async () => {
    await makeKeys();
    await updateUser({ banned: true });
    await remindRecovery();
    await t.run((ctx) =>
      ctx.runMutation(components.betterAuth.user.deleteUserAndAuthRecords, {
        userId: user.userId,
      }),
    );
    await remindRecovery();
    expect(await emailsOf(EmailKind.RecoveryReminder)).toEqual([]);
  });
});

test("old notices are deleted, recent ones stay", async () => {
  await t.run(async (ctx) => {
    for (const [key, age] of [
      ["old", 401],
      ["recent", 10],
    ] as const) {
      await ctx.db.insert("emailNotice", {
        userId: user.userId,
        key,
        sentAt: Date.now() - age * DAY_MS,
      });
    }
  });
  await remind();
  const notices = await t.run((ctx) => ctx.db.query("emailNotice").collect());
  expect(notices.map((notice) => notice.key)).toEqual(["recent"]);
});
