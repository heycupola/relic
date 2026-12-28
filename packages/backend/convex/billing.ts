import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import type { Id as BetterAuthId } from "./betterAuth/_generated/dataModel";
import { autumnApi, type BillingCustomer } from "./lib/autumn";
import {
  findUser,
  findUserPlan,
  listActiveOwnedProjects,
  listActiveSharesByProject,
  loadUser,
  type User,
} from "./lib/data";
import type { PlanSetup } from "./lib/autumnPlans";
import { betterAuthAdapter } from "./lib/betterAuthStore";
import { createError, ErrorCode } from "./lib/errors";
import { createLogger } from "./lib/logger";
import {
  countSeats,
  findMemberPlan,
  findOrganization,
  getOrganizationPlanState,
  parseOrganizationCustomerId,
} from "./lib/organizations";
import { protectedAction, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import {
  ADD_ON_PRICES_USD,
  BillingFeature,
  type BillingInterval,
  type BillingFeatureId,
  FREE_END_NOTICE_MS,
  GRACE_PERIOD_DAYS,
  getPlanName,
  getPlanState,
  getPricingSchedule,
  getTeamSeats,
  isNewPricingLive,
  LEGACY_PRO_PLAN_ID,
  PLAN_PRICES_USD,
  type PlanState,
  PLANS,
  PRO_PLAN_ID,
  PRO_TRIAL_DAYS,
  PRO_YEARLY_PLAN_ID,
  PRO_YEARLY_PRICE_USD,
  paidSharesFor,
} from "./lib/plans";
import { checkRateLimit } from "./lib/rateLimit";
import { getSiteUrl } from "./lib/site";
import { EmailKind, ErrorSeverity } from "./lib/types";

const log = createLogger("billing");

export const billingIntervalValidator = v.union(v.literal("month"), v.literal("year"));

const MAX_SYNC_ATTEMPTS = 6;
const STALE_SYNC_MS = 10 * 60 * 1000;

export function toBillingCustomer(user: Pick<User, "_id" | "name" | "email">): BillingCustomer {
  return { id: user._id, name: user.name, email: user.email };
}

export function requirePlanFeature(
  state: PlanState,
  feature: "canShare" | "serviceAccounts" | "apiKeys",
  message: string,
): void {
  if (!state.limits[feature]) {
    createError({
      code: ErrorCode.PRO_PLAN_REQUIRED,
      message,
      severity: ErrorSeverity.Medium,
    });
  }
}

/**
 * Marks the billable usage of a user, or of an organization's billing customer, as changed and makes sure exactly one sync job is in flight.
 * Call this from any mutation that changes active projects or shares.
 */
export async function requestUsageSync(ctx: MutationCtx, userId: string): Promise<void> {
  const state = await ctx.db
    .query("billingSync")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();

  const now = Date.now();

  if (!state) {
    await ctx.db.insert("billingSync", {
      userId,
      dirty: true,
      running: true,
      attempts: 0,
      startedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.billing._syncUsage, { userId });
    return;
  }

  const isStale = state.running && (state.startedAt ?? 0) < now - STALE_SYNC_MS;
  if (state.running && !isStale) {
    if (!state.dirty) await ctx.db.patch(state._id, { dirty: true });
    return;
  }

  await ctx.db.patch(state._id, { dirty: true, running: true, attempts: 0, startedAt: now });
  await ctx.scheduler.runAfter(0, internal.billing._syncUsage, { userId });
}

type UsageReport = {
  customer: BillingCustomer;
  usage: Partial<Record<BillingFeatureId, number>>;
  /** Only for an organization: the seats its Team plan has to cover. */
  teamSeats?: number;
};

export const _beginUsageSync = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }): Promise<UsageReport | null> => {
    const state = await ctx.db
      .query("billingSync")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (state) await ctx.db.patch(state._id, { dirty: false, startedAt: Date.now() });

    const organizationId = parseOrganizationCustomerId(userId);
    if (organizationId !== null) {
      const organization = await findOrganization(ctx, organizationId);
      if (!organization) return null;
      const { billed } = await countSeats(ctx, organizationId);
      return {
        customer: { id: userId, name: organization.name },
        usage: {},
        teamSeats: getTeamSeats(billed),
      };
    }

    const user = await findUser(ctx, userId);
    if (!user) return null;

    const projects = await listActiveOwnedProjects(ctx, userId);
    const { limits } = getPlanState(user);
    let paidShares = 0;
    for (const project of projects) {
      const shares = await listActiveSharesByProject(ctx, project._id);
      paidShares += paidSharesFor(shares.length, limits);
    }

    return {
      customer: toBillingCustomer(user),
      usage: {
        [BillingFeature.Projects]: projects.length,
        [BillingFeature.AdditionalShares]: paidShares,
      },
    };
  },
});

export const _finishUsageSync = internalMutation({
  args: { userId: v.string(), error: v.optional(v.string()) },
  handler: async (ctx, { userId, error }) => {
    const state = await ctx.db
      .query("billingSync")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!state) return;

    if (error) {
      const attempts = state.attempts + 1;
      if (attempts >= MAX_SYNC_ATTEMPTS) {
        log.error("Usage sync gave up", { userId, attempts, error });
        await ctx.db.patch(state._id, { running: false, attempts, lastError: error });
        return;
      }
      const backoffMs = Math.min(30_000 * 2 ** attempts, 60 * 60 * 1000);
      // Backoff can exceed STALE_SYNC_MS; dating the run to its retry keeps a second chain from starting.
      await ctx.db.patch(state._id, {
        attempts,
        lastError: error,
        startedAt: Date.now() + backoffMs,
      });
      await ctx.scheduler.runAfter(backoffMs, internal.billing._syncUsage, { userId });
      return;
    }

    if (state.dirty) {
      await ctx.db.patch(state._id, {
        attempts: 0,
        lastSyncedAt: Date.now(),
        startedAt: Date.now(),
      });
      await ctx.scheduler.runAfter(0, internal.billing._syncUsage, { userId });
      return;
    }

    await ctx.db.patch(state._id, {
      running: false,
      attempts: 0,
      lastSyncedAt: Date.now(),
      lastError: undefined,
    });
  },
});

/** Reconciles Autumn's recorded usage with the real counts by tracking only the difference. */
export const _syncUsage = internalAction({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const desired = await ctx.runMutation(internal.billing._beginUsageSync, { userId });
    if (!desired) {
      await ctx.runMutation(internal.billing._finishUsageSync, { userId });
      return;
    }

    try {
      const snapshot = await autumnApi.getSnapshot(desired.customer);
      const { usage: recorded } = snapshot;

      if (
        desired.teamSeats !== undefined &&
        snapshot.hasActiveTeam &&
        snapshot.teamSeats !== desired.teamSeats
      ) {
        await autumnApi.setTeamSeats(userId, desired.teamSeats);
      }

      for (const [featureId, target] of Object.entries(desired.usage) as [
        BillingFeatureId,
        number,
      ][]) {
        const current = recorded[featureId];
        if (current === undefined) continue;
        const delta = target - current;
        if (delta !== 0) await autumnApi.track(userId, featureId, delta);
      }

      await ctx.runMutation(internal.billing._finishUsageSync, { userId });
    } catch (error) {
      log.warn("Usage sync failed", { userId, error: String(error) });
      await ctx.runMutation(internal.billing._finishUsageSync, { userId, error: String(error) });
    }
  },
});

export const _loadCustomer = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const user = await findUser(ctx, userId);
    return user
      ? {
          customer: toBillingCustomer(user),
          hasPro: user.hasPro,
          subscriptionPlanId: user.subscriptionPlanId,
          trialEndsAt: user.trialEndsAt,
        }
      : null;
  },
});

export const _loadSubscriptionPlanId = internalQuery({
  args: { userId: v.string() },
  returns: v.string(),
  handler: async (ctx, { userId }) =>
    (await findUserPlan(ctx, userId))?.subscriptionPlanId ?? LEGACY_PRO_PLAN_ID,
});

/** SSO and SCIM come with the organization's plan, or with the $9 Pro of the person setting it up. */
export const _canConfigureSso = internalQuery({
  args: { userId: v.string(), organizationId: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { userId, organizationId }) => {
    if (organizationId && (await getOrganizationPlanState(ctx, organizationId)).isPro) return true;
    const user = await findUser(ctx, userId);
    return user !== null && getPlanState(user).limits.sso;
  },
});

/** The trial is for people who never had Pro. */
function canStartTrial(user: User): boolean {
  return isNewPricingLive() && !user.hasPro && !user.planDowngradedAt && !user.subscriptionPlanId;
}

export const _loadCheckoutOptions = internalQuery({
  args: { userId: v.string(), interval: billingIntervalValidator },
  returns: v.object({ planId: v.string(), trial: v.boolean() }),
  handler: async (ctx, { userId, interval }) => {
    if (!isNewPricingLive()) return { planId: LEGACY_PRO_PLAN_ID, trial: false };
    return {
      planId: interval === "year" ? PRO_YEARLY_PLAN_ID : PRO_PLAN_ID,
      trial: canStartTrial(await loadUser(ctx, userId)),
    };
  },
});

/**
 * Clients that can't ask for a billing interval, such as the terminal, leave it out. They get the
 * dashboard page where the person picks one.
 */
export async function createProCheckoutUrl(
  ctx: Pick<ActionCtx, "runQuery">,
  customer: BillingCustomer,
  interval?: BillingInterval,
): Promise<string | null> {
  if (interval === undefined && isNewPricingLive()) {
    return `${getSiteUrl()}/dashboard?action=upgrade`;
  }
  const options = await ctx.runQuery(internal.billing._loadCheckoutOptions, {
    userId: customer.id,
    interval: interval ?? "month",
  });
  return await autumnApi.createProCheckoutUrl(customer, options);
}

/** Keeps the last known plan after a cancellation: it tells an ended trial from a lapsed subscription. */
async function recordSubscription(
  ctx: MutationCtx,
  userId: string,
  subscription: { planId?: string; trialEndsAt?: number },
): Promise<boolean> {
  const { planId, trialEndsAt } = subscription;
  if (!planId) return false;

  const existing = await findUserPlan(ctx, userId);
  if (existing?.subscriptionPlanId === planId && existing.trialEndsAt === trialEndsAt) return false;

  const fields = { subscriptionPlanId: planId, trialEndsAt, updatedAt: Date.now() };
  if (existing) await ctx.db.patch(existing._id, fields);
  else await ctx.db.insert("userPlan", { userId, ...fields });
  return true;
}

export const _applyPlan = internalMutation({
  args: {
    userId: v.string(),
    hasPro: v.boolean(),
    planId: v.optional(v.string()),
    trialEndsAt: v.optional(v.number()),
    paymentFailed: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, hasPro, planId, trialEndsAt, paymentFailed }) => {
    const user = await findUser(ctx, userId);
    if (!user) return { changed: false };

    const planChanged = hasPro && (await recordSubscription(ctx, userId, { planId, trialEndsAt }));
    if (user.hasPro === hasPro) {
      // The included collaborators differ between plans, so the billable usage can too.
      if (planChanged) await requestUsageSync(ctx, userId);
      return { changed: planChanged };
    }

    const userId_ = user._id as BetterAuthId<"user">;

    if (hasPro) {
      await ctx.runMutation(components.betterAuth.user.upgradeToPro, { userId: userId_ });
      await ctx.scheduler.runAfter(0, internal.emails._send, {
        userId,
        to: user.email,
        data: {
          kind: EmailKind.PlanUpgraded,
          userName: user.name,
          sharesPerProject: getPlanState({ hasPro: true, subscriptionPlanId: planId }).limits
            .includedSharesPerProject,
          trialEndsAt,
        },
      });
    } else {
      await ctx.runMutation(components.betterAuth.user.downgradeToFree, { userId: userId_ });
      const state = getPlanState({ ...user, hasPro: false, planDowngradedAt: Date.now() });
      // An ended trial has no grace period to announce.
      await queueEmail(
        ctx,
        user,
        state.inGracePeriod
          ? {
              kind: EmailKind.GracePeriodStarted,
              userName: user.name,
              daysRemaining: GRACE_PERIOD_DAYS,
              readOnlyAfter: state.plan === "none",
              paymentFailed,
            }
          : { kind: EmailKind.TrialEnded, paymentFailed },
      );
    }

    await requestUsageSync(ctx, userId);
    log.info(hasPro ? "Upgraded to Pro" : "Pro ended", { userId });
    return { changed: true };
  },
});

/** Pulls the customer's subscription state from Autumn and applies it locally. */
export async function refreshPlan(
  ctx: ActionCtx,
  userId: string,
): Promise<{ hasPro: boolean } | null> {
  const loaded = await ctx.runQuery(internal.billing._loadCustomer, { userId });
  if (!loaded) return null;

  const { hasActivePro, planId, trialEndsAt, isProPastDue } = await autumnApi.getSnapshot(
    loaded.customer,
  );
  const planChanged =
    hasActivePro &&
    planId !== undefined &&
    (planId !== loaded.subscriptionPlanId || trialEndsAt !== loaded.trialEndsAt);
  if (hasActivePro !== loaded.hasPro || planChanged) {
    await ctx.runMutation(internal.billing._applyPlan, {
      userId,
      hasPro: hasActivePro,
      planId,
      trialEndsAt,
      paymentFailed: isProPastDue || undefined,
    });
  }
  return { hasPro: hasActivePro };
}

export const _refreshPlan = internalAction({
  args: { userId: v.string() },
  returns: v.union(v.null(), v.object({ hasPro: v.boolean() })),
  handler: async (ctx, { userId }) => refreshPlan(ctx, userId),
});

const RECONCILE_PAGE_SIZE = 50;

/** Daily safety net for missed Autumn webhooks; walks candidates page by page. */
export const _reconcilePlans = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor = null }) => {
    const page = await ctx.runQuery(components.betterAuth.user.loadPlanReconcileCandidates, {
      cursor,
      numItems: RECONCILE_PAGE_SIZE,
    });

    let failed = 0;
    for (const userId of page.userIds) {
      try {
        await refreshPlan(ctx, userId);
      } catch (error) {
        failed++;
        log.warn("Plan reconcile failed", { userId, error: String(error) });
      }
    }

    log.info("Plan reconcile page done", { checked: page.userIds.length, failed });

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.billing._reconcilePlans, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

type AutumnWebhookPayload = {
  type?: string;
  data?: {
    customer_id?: unknown;
    customerId?: unknown;
    customer?: { id?: unknown };
  };
};

/** Works with both legacy `customer.products.updated` and v2 `billing.updated` payloads. */
export function getWebhookCustomerId(payload: unknown): string | null {
  const data = (payload as AutumnWebhookPayload | null)?.data;
  const id = data?.customer_id ?? data?.customerId ?? data?.customer?.id;
  return typeof id === "string" && id.length > 0 && id.length < 100 ? id : null;
}

export const refreshMyPlan = protectedAction({
  args: {},
  returns: v.object({ hasPro: v.boolean() }),
  handler: async (ctx): Promise<{ hasPro: boolean }> => {
    await checkRateLimit(ctx, "read");
    const result = await refreshPlan(ctx, ctx.userId);
    return { hasPro: result?.hasPro ?? false };
  },
});

export const getBillingOverview = protectedQuery({
  args: {},
  handler: async (ctx) => {
    const user = await loadUser(ctx, ctx.userId);
    const state = getPlanState(user);
    const projects = await listActiveOwnedProjects(ctx, ctx.userId);
    const included = state.limits.includedProjects;
    const memberPlan = state.isPro ? null : await findMemberPlan(ctx, ctx.userId);
    const offered = isNewPricingLive() ? "pro" : "legacyPro";
    const isYearly = state.isPro && user.subscriptionPlanId === PRO_YEARLY_PLAN_ID;

    return {
      plan: state.isPro ? ("pro" as const) : state.plan,
      planName: memberPlan?.name ?? getPlanName(state),
      priceUsd: isYearly
        ? PRO_YEARLY_PRICE_USD
        : state.plan === "legacyPro" || state.plan === "pro"
          ? PLAN_PRICES_USD[state.plan]
          : 0,
      interval: isYearly ? ("year" as const) : ("month" as const),
      canWrite: state.canWrite || memberPlan !== null,
      trialEndsAt: state.isTrial ? user.trialEndsAt : undefined,
      freeEndsAt: state.plan === "free" ? getPricingSchedule().freeEndsAt : null,
      isPro: state.isPro,
      inGracePeriod: state.inGracePeriod,
      gracePeriodDaysRemaining: state.gracePeriodDaysRemaining,
      isRestricted: state.isRestricted && projects.length > included,
      limits: state.limits,
      prices: ADD_ON_PRICES_USD,
      /** What this account gets when it starts Pro now. */
      offer: {
        priceUsd: PLAN_PRICES_USD[offered],
        yearlyPriceUsd: offered === "pro" ? PRO_YEARLY_PRICE_USD : null,
        limits: PLANS[offered],
        trialDays: canStartTrial(user) ? PRO_TRIAL_DAYS : 0,
      },
      projects: {
        active: projects.length,
        included,
        paid: state.isPro ? Math.max(0, projects.length - included) : 0,
      },
    };
  },
});

const FREE_END_PAGE_SIZE = 50;

/**
 * Emails the accounts on Free that the plan ends. Nothing schedules it: run it by hand once
 * FREE_PLAN_ENDS_AT is set, first with `dryRun` to see the count. A second run skips the accounts
 * that already have the email.
 *
 *     bunx convex run billing:_announceFreeEnd '{"dryRun": true}' --prod
 */
export const _announceFreeEnd = internalAction({
  args: {
    dryRun: v.boolean(),
    cursor: v.optional(v.union(v.string(), v.null())),
    total: v.optional(v.number()),
  },
  returns: v.object({ total: v.number(), isDone: v.boolean() }),
  handler: async (ctx, { dryRun, cursor = null, total = 0 }) => {
    const { freeEndsAt } = getPricingSchedule();
    if (freeEndsAt === null)
      throw new Error("The new pricing is off or FREE_PLAN_ENDS_AT is not set");
    if (freeEndsAt - Date.now() < FREE_END_NOTICE_MS) {
      throw new Error("FREE_PLAN_ENDS_AT must be at least 30 days away when the notice goes out");
    }

    let next: string | null = cursor;
    let count = total;
    for (;;) {
      const page: { queued: number; isDone: boolean; continueCursor: string } =
        await ctx.runMutation(internal.billing._announceFreeEndPage, {
          cursor: next,
          dryRun,
          freeEndsAt,
        });
      count += page.queued;
      if (page.isDone) break;
      next = page.continueCursor;
    }

    log.info("Free end notice", { dryRun, count });
    return { total: count, isDone: true };
  },
});

export const _announceFreeEndPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), dryRun: v.boolean(), freeEndsAt: v.number() },
  returns: v.object({ queued: v.number(), isDone: v.boolean(), continueCursor: v.string() }),
  handler: async (ctx, { cursor, dryRun, freeEndsAt }) => {
    const page = await ctx.runQuery(betterAuthAdapter.findMany, {
      model: "user",
      where: [{ field: "hasPro", value: false }],
      paginationOpts: { numItems: FREE_END_PAGE_SIZE, cursor },
    });

    let queued = 0;
    for (const { _id } of page.page as { _id: string }[]) {
      const user = await findUser(ctx, _id);
      if (!user || getPlanState(user).plan !== "free") continue;
      const plan = await findUserPlan(ctx, _id);
      if (plan?.freeEndNoticeSentAt) continue;

      queued++;
      if (dryRun) continue;

      const now = Date.now();
      if (plan) await ctx.db.patch(plan._id, { freeEndNoticeSentAt: now, updatedAt: now });
      else
        await ctx.db.insert("userPlan", { userId: _id, freeEndNoticeSentAt: now, updatedAt: now });
      // Spread the sends so a large list stays under the email provider's rate limit.
      await ctx.scheduler.runAfter(queued * 600, internal.emails._send, {
        userId: _id,
        to: user.email,
        data: {
          kind: EmailKind.FreePlanEnding,
          userName: user.name,
          endsAt: freeEndsAt,
          priceUsd: PLAN_PRICES_USD.pro,
          yearlyPriceUsd: PRO_YEARLY_PRICE_USD,
          trialDays: PRO_TRIAL_DAYS,
        },
      });
    }

    return { queued, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/**
 * Run after each deploy, so the plans the code sells exist in the deployment's Autumn account.
 * Fails when one of them has another price, which has to be settled in Autumn by hand.
 */
export const _setUpPlans = internalAction({
  args: {},
  handler: async (): Promise<PlanSetup> => {
    const result = await autumnApi.setUpPlans();
    const wrong = result.plans.filter((plan) => plan.mismatches.length > 0);
    if (wrong.length > 0) {
      throw new Error(`Autumn plans differ from the code: ${JSON.stringify(wrong)}`);
    }
    return result;
  },
});
