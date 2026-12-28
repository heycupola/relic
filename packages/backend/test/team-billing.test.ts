import type { GenericCtx } from "@convex-dev/better-auth";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { DataModel } from "../convex/_generated/dataModel";
import { createAuthOptions } from "../convex/auth";
import authSchema from "../convex/betterAuth/schema";
import { betterAuthAdapter } from "../convex/lib/betterAuthStore";
import { ErrorCode } from "../convex/lib/errors";
import { getTeamMonthlyPrice, TEAM_PLAN_ID } from "../convex/lib/plans";
import { EmailKind } from "../convex/lib/types";
import schema from "../convex/schema";
import { betterAuthModules, expectConvexError, listEmails, mockBilling, modules } from "./setup";

type Account = {
  id: string;
  email: string;
  asUser: ReturnType<TestConvex<typeof schema>["withIdentity"]>;
};

// The shape of an RSA-wrapped key; this test never opens it.
const WRAPPED_KEY = `${"A".repeat(342)}==`;

const DAY = 24 * 60 * 60 * 1000;

let t: TestConvex<typeof schema>;

function createTestAuth(ctx: GenericCtx<DataModel>) {
  const options = createAuthOptions(ctx);
  return betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
}

function asSignedIn<T>(
  account: Account,
  fn: (auth: ReturnType<typeof createTestAuth>, headers: Headers) => Promise<T>,
) {
  return t.run(async (ctx) => {
    const auth = createTestAuth(ctx);
    const context = await auth.$context;
    const { headers } = await context.test.login({ userId: account.id });
    return await fn(auth, new Headers({ cookie: headers.get("cookie") ?? "" }));
  });
}

async function createAccount(name: string): Promise<Account> {
  const now = Date.now();
  const email = `${name}@acme.test`;
  const doc = await t.run((ctx) =>
    ctx.runMutation(betterAuthAdapter.create, {
      input: {
        model: "user",
        data: {
          email,
          name,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          hasPro: false,
          publicKey: `key-${name}`,
        },
      },
    }),
  );
  const id = String(doc._id);
  return { id, email, asUser: t.withIdentity({ subject: id, email, name }) };
}

async function createOrganization(owner: Account, slug = "acme"): Promise<string> {
  const organization = await asSignedIn(owner, (auth, headers) =>
    auth.api.createOrganization({ headers, body: { name: "Acme", slug } }),
  );
  return String(organization.id);
}

const join = (organizationId: string, account: Account, role: "member" | "admin" = "member") =>
  t.run(async (ctx) => {
    await createTestAuth(ctx).api.addMember({
      body: { organizationId, userId: account.id, role },
    });
  });

const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
const customerOf = (organizationId: string) => `org_${organizationId}`;
const seatsOf = (organizationId: string) => mockBilling.getTeamSeats(customerOf(organizationId));
const billingOf = (account: Account, organizationId: string) =>
  account.asUser.query(api.organizationBilling.getTeamBilling, { organizationId });

async function pay(owner: Account, organizationId: string) {
  mockBilling.setTeam(customerOf(organizationId), true);
  await owner.asUser.action(api.organizationBilling.refreshMyTeam, { organizationId });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEW_PRICING_LAUNCHED_AT", new Date(Date.now() - 1000).toISOString());
  mockBilling.reset();
  t = convexTest(schema, modules);
  t.registerComponent("betterAuth", authSchema, betterAuthModules);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Team billing", () => {
  test("charges for at least three people", () => {
    expect([1, 3, 4, 10].map(getTeamMonthlyPrice)).toEqual([30, 30, 40, 100]);
  });

  test("only admins can start it, and only after the launch", async () => {
    const owner = await createAccount("owner");
    const member = await createAccount("member");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);

    await expectConvexError(
      () => member.asUser.action(api.organizationBilling.startTeam, { organizationId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    vi.stubEnv("NEW_PRICING_LAUNCHED_AT", "");
    expect(await billingOf(owner, organizationId)).toMatchObject({ canStart: false });
    await expectConvexError(
      () => owner.asUser.action(api.organizationBilling.startTeam, { organizationId }),
      ErrorCode.INVALID_OPERATION,
    );
    expect(mockBilling.checkouts).toEqual([]);
  });

  test("checkout belongs to the organization, and paying opens its projects", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    expect(await billingOf(owner, organizationId)).toMatchObject({
      plan: null,
      canStart: true,
      people: 1,
      monthlyPriceUsd: 30,
    });

    const { url } = await owner.asUser.action(api.organizationBilling.startTeam, {
      organizationId,
    });
    expect(url).toContain("checkout");
    expect(mockBilling.checkouts).toEqual([
      { customerId: customerOf(organizationId), planId: TEAM_PLAN_ID, trial: true, seats: 3 },
    ]);

    await pay(owner, organizationId);
    expect(await billingOf(owner, organizationId)).toMatchObject({
      plan: "team",
      isSubscribed: true,
      canStart: false,
    });
    const created = await owner.asUser.action(api.project.createProject, {
      name: "app",
      encryptedProjectKey: "epk",
      organizationId,
    });
    expect(created.status).toBe("success");
    // Paying again must not open a second checkout.
    expect(
      await owner.asUser.action(api.organizationBilling.startTeam, { organizationId }),
    ).toEqual({ url: null });
    expect(mockBilling.checkouts).toHaveLength(1);
  });

  test("checkout covers everyone who is already in the organization", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    for (const name of ["a", "b", "c", "d"]) {
      await join(organizationId, await createAccount(name));
    }
    await owner.asUser.action(api.organizationBilling.startTeam, { organizationId });
    expect(mockBilling.checkouts.at(-1)).toMatchObject({ planId: TEAM_PLAN_ID, seats: 5 });
  });

  test("the paid seats follow the members, and never go below three", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    const others = await Promise.all(["a", "b", "c", "d"].map(createAccount));
    await join(organizationId, others[0]!);
    await settle();
    expect(seatsOf(organizationId)).toBeUndefined();

    await pay(owner, organizationId);
    expect(seatsOf(organizationId)).toBe(3);

    for (const other of others.slice(1)) await join(organizationId, other);
    await settle();
    expect(seatsOf(organizationId)).toBe(5);
    expect(await billingOf(owner, organizationId)).toMatchObject({
      people: 5,
      monthlyPriceUsd: 50,
    });

    await asSignedIn(others[0]!, (auth, headers) =>
      auth.api.leaveOrganization({ headers, body: { organizationId } }),
    );
    await settle();
    expect(seatsOf(organizationId)).toBe(4);

    for (const other of others.slice(1, 3)) {
      await asSignedIn(owner, (auth, headers) =>
        auth.api.removeMember({ headers, body: { organizationId, memberIdOrEmail: other.email } }),
      );
    }
    await settle();
    expect(seatsOf(organizationId)).toBe(3);
  });

  test("a deactivated member is not billed", async () => {
    const owner = await createAccount("owner");
    const member = await createAccount("member");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);
    for (const name of ["a", "b"]) await join(organizationId, await createAccount(name));
    await pay(owner, organizationId);
    expect(seatsOf(organizationId)).toBe(4);

    const setBanned = (banned: boolean) =>
      t.run(async (ctx) => {
        const context = await createTestAuth(ctx).$context;
        await context.internalAdapter.updateUser(member.id, { banned });
      });
    await setBanned(true);
    await settle();
    expect(seatsOf(organizationId)).toBe(3);
    await setBanned(false);
    await settle();
    expect(seatsOf(organizationId)).toBe(4);
  });

  test("a payment that stops ends the plan, and one that returns restores it", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    await pay(owner, organizationId);

    mockBilling.setTeam(customerOf(organizationId), false);
    await t.action(internal.organizationBilling._reconcileTeams, {});
    const ended = await billingOf(owner, organizationId);
    expect(ended).toMatchObject({ plan: null, isSubscribed: false, canStart: true });
    expect(ended?.readOnlyAt).toBeGreaterThan(Date.now());
    expect((await listEmails(t)).map(({ to, data }) => ({ to, kind: data.kind }))).toEqual([
      { to: owner.email, kind: EmailKind.TeamStarted },
      { to: owner.email, kind: EmailKind.GracePeriodStarted },
    ]);

    await pay(owner, organizationId);
    expect(await billingOf(owner, organizationId)).toMatchObject({
      plan: "team",
      readOnlyAt: null,
    });
  });

  test("the trial is shown, and has no grace period when it ends unpaid", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    expect(await billingOf(owner, organizationId)).toMatchObject({ trialDays: 7 });

    const trialEndsAt = Date.now() + 7 * DAY;
    mockBilling.setTeam(customerOf(organizationId), true, trialEndsAt);
    await t.action(internal.organizationBilling._refreshTeam, { organizationId });
    expect(await billingOf(owner, organizationId)).toMatchObject({ plan: "team", trialEndsAt });

    vi.setSystemTime(trialEndsAt + 1000);
    mockBilling.setTeam(customerOf(organizationId), false);
    await t.action(internal.organizationBilling._refreshTeam, { organizationId });
    const ended = await billingOf(owner, organizationId);
    expect(ended).toMatchObject({ plan: null, trialEndsAt: null, trialDays: 0, canStart: true });
    expect(ended?.readOnlyAt).toBeLessThanOrEqual(Date.now());
    expect(await owner.asUser.query(api.user.getCurrentUser, {})).toMatchObject({
      planName: "No plan",
    });
    expect((await listEmails(t)).at(-1)?.data).toMatchObject({
      kind: EmailKind.TrialEnded,
      organizationName: "Acme",
    });
  });

  test("a trial that turns into a paid plan has the grace period", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    mockBilling.setTeam(customerOf(organizationId), true, Date.now() + 7 * DAY);
    await t.action(internal.organizationBilling._refreshTeam, { organizationId });
    await pay(owner, organizationId);
    expect(await billingOf(owner, organizationId)).toMatchObject({ trialEndsAt: null });

    mockBilling.setTeam(customerOf(organizationId), false);
    await t.action(internal.organizationBilling._refreshTeam, { organizationId });
    expect((await billingOf(owner, organizationId))?.readOnlyAt).toBeGreaterThan(Date.now());
  });

  test("a second organization gives its admin no second trial", async () => {
    const owner = await createAccount("owner");
    const first = await createOrganization(owner);
    await pay(owner, first);
    const second = await createOrganization(owner, "second");

    expect(await billingOf(owner, second)).toMatchObject({ canStart: true, trialDays: 0 });
    await owner.asUser.action(api.organizationBilling.startTeam, { organizationId: second });
    expect(mockBilling.checkouts.at(-1)).toMatchObject({ trial: false });
  });

  test("Autumn never ends a plan that was set by hand", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    await t.mutation(internal.organizationProject._setOrganizationPlan, {
      organizationId,
      plan: "enterprise",
    });
    await t.action(internal.organizationBilling._refreshTeam, { organizationId });
    expect(await billingOf(owner, organizationId)).toMatchObject({
      plan: "enterprise",
      isSubscribed: false,
    });
  });

  test("deleting the organization cancels the subscription, with retries", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    await pay(owner, organizationId);

    mockBilling.failCancellation = true;
    await asSignedIn(owner, (auth, headers) =>
      auth.api.deleteOrganization({ headers, body: { organizationId } }),
    );
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(mockBilling.cancelled).toHaveLength(1);
    mockBilling.failCancellation = false;
    await settle();
    expect(mockBilling.cancelled).toEqual([
      { customerId: customerOf(organizationId), planId: TEAM_PLAN_ID },
      { customerId: customerOf(organizationId), planId: TEAM_PLAN_ID },
    ]);
  });

  test("the subscription ends when the last member deletes their account", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    await pay(owner, organizationId);

    await owner.asUser.action(api.user.deleteAccount, {});
    await settle();
    expect(mockBilling.cancelled).toEqual([
      { customerId: customerOf(organizationId), planId: TEAM_PLAN_ID },
    ]);
  });

  test("members use their vault and see the plan's name without a plan of their own", async () => {
    const owner = await createAccount("owner");
    const member = await createAccount("member");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);
    const current = () => member.asUser.query(api.user.getCurrentUser, {});
    const save = () =>
      member.asUser.mutation(api.vault.put, {
        ownerId: member.id,
        ref: "3b1f8a52-6c1d-4f7e-9a54-0d2c8e7b6f10",
        expectedRevision: 0,
        ciphertext: "AAAA",
        wrappedKey: WRAPPED_KEY,
        publicKey: "key-member",
      });

    expect(await current()).toMatchObject({ planName: "No plan", canWrite: false });
    await expectConvexError(save, ErrorCode.PRO_PLAN_REQUIRED);

    await pay(owner, organizationId);
    expect(await current()).toMatchObject({ planName: "Team", canWrite: true, hasPro: false });
    expect(await member.asUser.query(api.billing.getBillingOverview, {})).toMatchObject({
      planName: "Team",
      canWrite: true,
      isPro: false,
    });
    await save();

    // Personal projects still need Pro.
    const personal = await member.asUser.action(api.project.createProject, {
      name: "mine",
      encryptedProjectKey: "epk",
    });
    expect(personal.status).toBe("requiresProPlan");
  });

  test("SSO and SCIM open with the organization's plan", async () => {
    const owner = await createAccount("owner");
    const organizationId = await createOrganization(owner);
    const allowed = (organization?: string) =>
      t.query(internal.billing._canConfigureSso, {
        userId: owner.id,
        organizationId: organization,
      });
    const createToken = () =>
      asSignedIn(owner, (auth, headers) =>
        auth.api.generateSCIMToken({ headers, body: { providerId: "okta-scim", organizationId } }),
      );

    expect(await allowed(organizationId)).toBe(false);
    await expect(createToken()).rejects.toThrow("Team plan");
    await pay(owner, organizationId);
    expect(await allowed(organizationId)).toBe(true);
    expect(await allowed()).toBe(false);
    expect((await createToken()).scimToken).toBeTruthy();
  });
});
