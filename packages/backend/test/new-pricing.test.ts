import { ConvexError } from "convex/values";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import { assertProjectPlanAllowsWrites } from "../convex/lib/access";
import { ErrorCode, toHttpErrorResponse } from "../convex/lib/errors";
import {
  GRACE_PERIOD_MS,
  getPlanName,
  getPlanState,
  LEGACY_PRO_PLAN_ID,
  PRO_PLAN_ID,
  PRO_YEARLY_PLAN_ID,
} from "../convex/lib/plans";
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

const DAY = 24 * 60 * 60 * 1000;

describe("plan state after the launch", () => {
  const launchedAt = 1_800_000_000_000;
  const freeEndsAt = launchedAt + 40 * DAY;
  const schedule = { launchedAt, freeEndsAt };
  const before = launchedAt - 100 * DAY;

  test("nothing changes until the launch date is set", () => {
    const state = getPlanState({ hasPro: false, createdAt: launchedAt + DAY }, launchedAt + DAY, {
      launchedAt: null,
      freeEndsAt: null,
    });
    expect(state).toMatchObject({ plan: "free", canWrite: true });
  });

  test("new accounts have no plan", () => {
    const now = launchedAt + DAY;
    const state = getPlanState({ hasPro: false, createdAt: now }, now, schedule);
    expect(state).toMatchObject({ plan: "none", canWrite: false });
    expect(state.limits.includedProjects).toBe(0);
    expect(getPlanName(state)).toBe("No plan");
  });

  test("existing Free accounts keep the plan until it ends", () => {
    const user = { hasPro: false, createdAt: before };
    expect(getPlanState(user, freeEndsAt - 1, schedule).plan).toBe("free");
    expect(getPlanState(user, freeEndsAt, schedule)).toMatchObject({
      plan: "none",
      canWrite: false,
    });
  });

  test("Free has no end until its date is set", () => {
    const user = { hasPro: false, createdAt: before };
    const state = getPlanState(user, launchedAt + 1000 * DAY, { launchedAt, freeEndsAt: null });
    expect(state.plan).toBe("free");
  });

  test("subscribers without a recorded plan keep the $9 entitlements", () => {
    const state = getPlanState({ hasPro: true, createdAt: before }, freeEndsAt + DAY, schedule);
    expect(state.plan).toBe("legacyPro");
    expect(state.limits).toMatchObject({ includedSharesPerProject: 5, sso: true });
  });

  test("a cancelled subscription has a grace period and then no plan", () => {
    const planDowngradedAt = launchedAt + DAY;
    const user = { hasPro: false, createdAt: before, planDowngradedAt };
    expect(getPlanState(user, planDowngradedAt + DAY, schedule)).toMatchObject({
      plan: "none",
      canWrite: true,
      inGracePeriod: true,
    });
    expect(getPlanState(user, planDowngradedAt + GRACE_PERIOD_MS, schedule).canWrite).toBe(false);
  });

  test("an ended trial has no grace period, a paid month after it does", () => {
    const trialEndsAt = launchedAt + 7 * DAY;
    const user = {
      hasPro: false,
      createdAt: launchedAt,
      subscriptionPlanId: PRO_PLAN_ID,
      trialEndsAt,
    };
    const ended = { ...user, planDowngradedAt: trialEndsAt + 1000 };
    expect(getPlanState(ended, trialEndsAt + 2000, schedule).canWrite).toBe(false);
    const lapsed = { ...user, planDowngradedAt: trialEndsAt + 30 * DAY };
    expect(getPlanState(lapsed, trialEndsAt + 31 * DAY, schedule).canWrite).toBe(true);
  });

  test("a running trial is named", () => {
    const state = getPlanState(
      { hasPro: true, subscriptionPlanId: PRO_PLAN_ID, trialEndsAt: launchedAt + DAY },
      launchedAt,
      schedule,
    );
    expect(state.plan).toBe("pro");
    expect(getPlanName(state)).toBe("Pro trial");
  });
});

describe("new pricing", () => {
  let t: TestConvex<typeof schema>;
  let owner: TestUser;
  let other: TestUser;
  let third: TestUser;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    const betterAuthSchema = await import("../convex/betterAuth/generatedSchema.ts");
    t.registerComponent("betterAuth", betterAuthSchema.default, betterAuthModules);
    [owner, other, third] = (await getTestUsers(t)) as [TestUser, TestUser, TestUser];
  });

  afterEach(() => {
    mockBilling.reset();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const isoFromNow = (ms: number) => new Date(Date.now() + ms).toISOString();
  /** Test accounts are created before this, so they count as existing Free accounts. */
  const launch = () => vi.stubEnv("NEW_PRICING_LAUNCHED_AT", new Date().toISOString());
  const launchBeforeSignup = () => vi.stubEnv("NEW_PRICING_LAUNCHED_AT", isoFromNow(-DAY));
  const endFree = () => {
    vi.stubEnv("NEW_PRICING_LAUNCHED_AT", new Date().toISOString());
    vi.stubEnv("FREE_PLAN_ENDS_AT", isoFromNow(-1));
  };
  const subscribe = async (user: TestUser, planId: string, trialEndsAt?: number) => {
    mockBilling.setPro(user.userId, true, { planId, trialEndsAt });
    await user.asUser.action(api.billing.refreshMyPlan, {});
  };
  const createProject = async (user: TestUser, name = "app") => {
    const result = await user.asUser.action(api.project.createProject, {
      name,
      encryptedProjectKey: "epk",
    });
    if (result.status !== "success") throw new Error(`expected success, got ${result.status}`);
    return result.projectId;
  };

  test("checkout sells the $9 plan before the launch and the trial after it", async () => {
    await owner.asUser.action(api.user.getProPlan, {});
    launch();
    await owner.asUser.action(api.user.getProPlan, { interval: "month" });
    await owner.asUser.action(api.user.getProPlan, { interval: "year" });

    expect(mockBilling.checkouts).toEqual([
      { customerId: owner.userId, planId: LEGACY_PRO_PLAN_ID, trial: false },
      { customerId: owner.userId, planId: PRO_PLAN_ID, trial: true },
      { customerId: owner.userId, planId: PRO_YEARLY_PLAN_ID, trial: true },
    ]);
  });

  test("the yearly plan is not sold before the launch", async () => {
    await owner.asUser.action(api.user.getProPlan, { interval: "year" });
    expect(mockBilling.checkouts).toEqual([
      { customerId: owner.userId, planId: LEGACY_PRO_PLAN_ID, trial: false },
    ]);
  });

  test("clients that send no interval get the page where the person picks one", async () => {
    launch();
    const link = await owner.asUser.action(api.user.getProPlan, {});
    expect(JSON.stringify(link)).toContain("/dashboard?action=upgrade");
    expect(mockBilling.checkouts).toEqual([]);
  });

  test("the yearly plan has the rights of Pro and shows its own price", async () => {
    launchBeforeSignup();
    await subscribe(owner, PRO_YEARLY_PLAN_ID);
    expect(await owner.asUser.query(api.billing.getBillingOverview, {})).toMatchObject({
      plan: "pro",
      priceUsd: 120,
      interval: "year",
      canWrite: true,
      limits: { includedProjects: 5, includedSharesPerProject: 2, canPurchaseShares: false },
    });
  });

  test("the overview offers what checkout sells", async () => {
    const offer = async () => (await owner.asUser.query(api.billing.getBillingOverview, {})).offer;
    expect(await offer()).toMatchObject({
      priceUsd: 9,
      yearlyPriceUsd: null,
      trialDays: 0,
      limits: { sso: true },
    });
    launch();
    expect(await offer()).toMatchObject({
      priceUsd: 12,
      yearlyPriceUsd: 120,
      trialDays: 7,
      limits: { includedSharesPerProject: 2, canPurchaseShares: false, sso: false },
    });
  });

  test("people who had Pro get no second trial", async () => {
    await setPlan(t, owner.userId, "pro");
    await setPlan(t, owner.userId, "free");
    launch();
    await owner.asUser.action(api.user.getProPlan, { interval: "month" });
    expect(mockBilling.checkouts.at(-1)).toMatchObject({ planId: PRO_PLAN_ID, trial: false });
  });

  test("a new account cannot create a project without a plan", async () => {
    launchBeforeSignup();
    const result = await owner.asUser.action(api.project.createProject, {
      name: "app",
      encryptedProjectKey: "epk",
    });
    expect(result.status).toBe("requiresProPlan");
    expect(await owner.asUser.query(api.user.getCurrentUser, {})).toMatchObject({
      planName: "No plan",
      canWrite: false,
      hasPro: false,
    });
  });

  test("the trial is recorded and unlocks Pro", async () => {
    launchBeforeSignup();
    const trialEndsAt = Date.now() + 7 * DAY;
    await subscribe(owner, PRO_PLAN_ID, trialEndsAt);

    expect(await owner.asUser.query(api.billing.getBillingOverview, {})).toMatchObject({
      plan: "pro",
      planName: "Pro trial",
      priceUsd: 12,
      trialEndsAt,
      canWrite: true,
      offer: { trialDays: 0 },
    });
    await createProject(owner);
  });

  test("the new Pro stops at two collaborators, the $9 plan sells more", async () => {
    launch();
    const share = async (from: TestUser, projectId: Awaited<ReturnType<typeof createProject>>) => {
      await t.run(async (ctx) => {
        for (const userId of ["a", "b"]) {
          const now = Date.now();
          await ctx.db.insert("projectShare", {
            projectId,
            userId,
            encryptedProjectKey: "k",
            sharedBy: from.userId,
            sharedAt: now,
            createdAt: now,
            updatedAt: now,
          });
        }
      });
      return await from.asUser.action(api.projectShare.shareProject, {
        projectId,
        userEmail: third.email,
        encryptedProjectKey: "k",
        confirmPayment: true,
      });
    };

    await subscribe(owner, PRO_PLAN_ID);
    const projectId = await createProject(owner);
    await expectConvexError(() => share(owner, projectId), ErrorCode.PROJECT_SHARES_LIMIT_REACHED);

    await subscribe(other, LEGACY_PRO_PLAN_ID);
    expect(await share(other, await createProject(other))).toMatchObject({ success: true });
  });

  test("only plans with SSO can configure it", async () => {
    launch();
    await subscribe(owner, PRO_PLAN_ID);
    await subscribe(other, LEGACY_PRO_PLAN_ID);
    const canConfigure = (user: TestUser) =>
      t.query(internal.billing._canConfigureSso, { userId: user.userId });
    expect(await canConfigure(owner)).toBe(false);
    expect(await canConfigure(other)).toBe(true);
    expect(await canConfigure(third)).toBe(false);
  });

  test("moving between Pro plans updates the entitlements", async () => {
    launch();
    await subscribe(owner, LEGACY_PRO_PLAN_ID);
    await subscribe(owner, PRO_PLAN_ID);
    expect((await owner.asUser.query(api.billing.getBillingOverview, {})).priceUsd).toBe(12);
  });

  test("when Free ends, its accounts can read and delete but not add", async () => {
    const projectId = await createProject(owner);
    const { id: environmentId } = await owner.asUser.mutation(api.environment.createEnvironment, {
      projectId,
      name: "development",
    });
    const { id: folderId } = await owner.asUser.mutation(api.folder.createFolder, {
      environmentId,
      name: "database",
    });
    endFree();

    expect(await owner.asUser.query(api.project.getProject, { projectId })).toMatchObject({
      encryptedProjectKey: "epk",
    });
    await owner.asUser.query(api.environment.getEnvironmentData, { environmentId });
    await owner.asUser.mutation(api.secret.exportSecrets, { projectId, environmentId });

    await expectConvexError(
      () =>
        owner.asUser.mutation(api.environment.createEnvironment, { projectId, name: "staging" }),
      ErrorCode.PRO_PLAN_REQUIRED,
    );
    await expectConvexError(
      () => owner.asUser.mutation(api.project.updateProject, { projectId, name: "renamed" }),
      ErrorCode.PRO_PLAN_REQUIRED,
    );

    await owner.asUser.mutation(api.folder.deleteFolder, { folderId });
    await owner.asUser.mutation(api.environment.deleteEnvironment, { environmentId });
    await owner.asUser.action(api.project.archiveProject, { projectId });
    await expectConvexError(
      () => owner.asUser.action(api.project.unarchiveProject, { projectId }),
      ErrorCode.PRO_PLAN_REQUIRED,
    );
  });

  describe("the refusal of a write without a plan", () => {
    const refusal = async (write: () => Promise<unknown>) => {
      const error = await write().then(
        () => null,
        (err: unknown) => err,
      );
      if (!(error instanceof ConvexError)) throw new Error("expected a ConvexError");
      const data = typeof error.data === "string" ? JSON.parse(error.data) : error.data;
      return { data, response: toHttpErrorResponse(error) };
    };

    test("links the account itself to the plans", async () => {
      const projectId = await createProject(owner);
      endFree();

      const { data, response } = await refusal(() =>
        owner.asUser.mutation(api.environment.createEnvironment, { projectId, name: "staging" }),
      );

      const upgradeUrl = "https://withrelic.com/dashboard?action=upgrade";
      const message =
        "Your account has no active plan, so it is read-only. You can still read and export your secrets. Choose a plan at https://withrelic.com/dashboard?action=upgrade to make changes.";
      expect(data).toEqual({
        code: ErrorCode.PRO_PLAN_REQUIRED,
        message,
        severity: "medium",
        upgradeUrl,
      });
      expect(response.status).toBe(402);
      expect(await response.json()).toEqual({
        error: message,
        code: ErrorCode.PRO_PLAN_REQUIRED,
        upgradeUrl,
      });
    });

    // Personal shares are read-only, so today no public function reaches this refusal.
    test("gives a collaborator no link", async () => {
      const projectId = await createProject(owner);
      endFree();

      const { data, response } = await refusal(() =>
        t.run(async (ctx) => {
          const project = await ctx.db.get(projectId);
          await assertProjectPlanAllowsWrites({ ...ctx, userId: other.userId }, project!);
        }),
      );

      const message = "The project owner has no active plan, so this project is read-only.";
      expect(data).toEqual({ code: ErrorCode.PRO_PLAN_REQUIRED, message, severity: "medium" });
      expect(await response.json()).toEqual({ error: message, code: ErrorCode.PRO_PLAN_REQUIRED });
    });
  });

  test("an account without a plan still reads what a Pro owner shares", async () => {
    launchBeforeSignup();
    await subscribe(owner, PRO_PLAN_ID);
    const projectId = await createProject(owner);
    await owner.asUser.action(api.projectShare.shareProject, {
      projectId,
      userEmail: third.email,
      encryptedProjectKey: "shared",
    });
    expect(await third.asUser.query(api.project.getProject, { projectId })).toMatchObject({
      encryptedProjectKey: "shared",
    });
  });

  test("account deletion cancels the plan the user has and removes its record", async () => {
    vi.useFakeTimers();
    launch();
    await subscribe(owner, PRO_PLAN_ID);
    await owner.asUser.action(api.user.deleteAccount, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(mockBilling.cancelled).toEqual([{ customerId: owner.userId, planId: PRO_PLAN_ID }]);
    expect(await t.run((ctx) => ctx.db.query("userPlan").collect())).toEqual([]);
  });

  describe("free end notice", () => {
    const announce = (dryRun: boolean) => t.action(internal.billing._announceFreeEnd, { dryRun });
    const sent = () =>
      t.run(async (ctx) =>
        (await ctx.db.query("userPlan").collect())
          .filter((plan) => plan.freeEndNoticeSentAt)
          .map((plan) => plan.userId),
      );

    test("refuses less than 30 days of notice", async () => {
      launch();
      await expect(announce(true)).rejects.toThrow();
      vi.stubEnv("FREE_PLAN_ENDS_AT", isoFromNow(29 * DAY));
      await expect(announce(false)).rejects.toThrow("30 days");
      expect(await sent()).toEqual([]);
    });

    test("counts first, then emails each Free account once", async () => {
      vi.useFakeTimers();
      launch();
      vi.stubEnv("FREE_PLAN_ENDS_AT", isoFromNow(31 * DAY));
      await subscribe(owner, PRO_PLAN_ID);
      const accounts = await t.run((ctx) =>
        ctx.runQuery(components.betterAuth.adapter.findMany, {
          model: "user",
          where: [{ field: "hasPro", value: false }],
          paginationOpts: { numItems: 100, cursor: null },
        }),
      );
      const free = accounts.page.length;
      expect(free).toBeGreaterThan(0);

      expect((await announce(true)).total).toBe(free);
      expect(await sent()).toEqual([]);

      expect((await announce(false)).total).toBe(free);
      const notified = await sent();
      expect(notified).toHaveLength(free);
      expect(notified).not.toContain(owner.userId);

      expect((await announce(false)).total).toBe(0);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    });
  });
});
