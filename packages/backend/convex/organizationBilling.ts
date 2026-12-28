import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { requestUsageSync } from "./billing";
import { autumnApi } from "./lib/autumn";
import { findUser } from "./lib/data";
import { createError, ErrorCode, permissionError } from "./lib/errors";
import { createLogger } from "./lib/logger";
import { protectedAction, protectedQuery } from "./lib/middleware";
import { queueEmailToAdmins } from "./lib/notify";
import {
  canStartTeamTrial,
  countSeats,
  findOrganization,
  findOrganizationMember,
  findOrganizationPlan,
  getOrganizationPlanState,
  isOrganizationAdmin,
  toOrganizationCustomerId,
} from "./lib/organizations";
import {
  GRACE_PERIOD_DAYS,
  GRACE_PERIOD_MS,
  getTeamMonthlyPrice,
  getTeamSeats,
  isNewPricingLive,
  PRO_TRIAL_DAYS,
  TEAM_MIN_PEOPLE,
  TEAM_PLAN_ID,
  TEAM_PRICE_PER_PERSON_USD,
} from "./lib/plans";
import { checkRateLimit } from "./lib/rateLimit";
import { EmailKind, ErrorSeverity, type ProtectedActionCtx } from "./lib/types";

const log = createLogger("organizationBilling");

const MAX_CANCEL_ATTEMPTS = 8;
const RECONCILE_PAGE_SIZE = 50;

/**
 * Reports the number of members to Autumn after someone joined, left or was deactivated. An
 * organization that lost its last member has nobody left to cancel, so its subscription ends here.
 */
export async function handleMembersChanged(
  ctx: MutationCtx,
  organizationId: string,
): Promise<void> {
  const plan = await findOrganizationPlan(ctx, organizationId);
  if (!plan?.isSubscribed) return;

  if ((await countSeats(ctx, organizationId)).members === 0) {
    await ctx.scheduler.runAfter(0, internal.organizationBilling._cancelTeam, { organizationId });
    return;
  }
  await requestUsageSync(ctx, toOrganizationCustomerId(organizationId));
}

export const _applyTeam = internalMutation({
  args: {
    organizationId: v.string(),
    hasTeam: v.boolean(),
    trialEndsAt: v.optional(v.number()),
    paymentFailed: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, hasTeam, trialEndsAt, paymentFailed }) => {
    const organization = await findOrganization(ctx, organizationId);
    if (!organization) return null;
    const plan = await findOrganizationPlan(ctx, organizationId);
    const isActive = plan !== null && plan.endedAt === undefined;
    const now = Date.now();

    if (!hasTeam) {
      // A plan that was set by hand has no subscription, so Autumn can't end it.
      if (!plan?.isSubscribed) return null;
      await ctx.db.patch(plan._id, {
        isSubscribed: false,
        ...(isActive && plan.plan === "team" && { endedAt: now }),
        updatedAt: now,
      });
      if (isActive && plan.plan === "team") {
        const { inGracePeriod } = await getOrganizationPlanState(ctx, organizationId, now);
        const about = { organizationId, organizationName: organization.name, paymentFailed };
        await queueEmailToAdmins(
          ctx,
          organizationId,
          inGracePeriod
            ? {
                kind: EmailKind.GracePeriodStarted,
                userName: "",
                daysRemaining: GRACE_PERIOD_DAYS,
                readOnlyAfter: true,
                ...about,
              }
            : { kind: EmailKind.TrialEnded, ...about },
        );
      }
      log.info("Team ended", { organizationId });
      return null;
    }

    if (isActive && plan.isSubscribed) {
      if (plan.trialEndsAt !== trialEndsAt) {
        await ctx.db.patch(plan._id, { trialEndsAt, updatedAt: now });
      }
      return null;
    }
    if (!plan) {
      await ctx.db.insert("organizationPlan", {
        organizationId,
        plan: "team",
        isSubscribed: true,
        trialEndsAt,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(plan._id, {
        plan: isActive ? plan.plan : "team",
        isSubscribed: true,
        trialEndsAt,
        endedAt: undefined,
        updatedAt: now,
      });
    }
    await requestUsageSync(ctx, toOrganizationCustomerId(organizationId));
    // A plan that was set by hand, such as Enterprise, only gets a subscription next to it.
    if (!isActive) {
      const { billed } = await countSeats(ctx, organizationId);
      await queueEmailToAdmins(ctx, organizationId, {
        kind: EmailKind.TeamStarted,
        organizationId,
        organizationName: organization.name,
        people: billed,
        monthlyPriceUsd: getTeamMonthlyPrice(billed),
        trialEndsAt,
      });
    }
    log.info("Team started", { organizationId });
    return null;
  },
});

/** Pulls the organization's subscription from Autumn and applies it locally. */
async function refreshTeam(ctx: ActionCtx, organizationId: string): Promise<boolean> {
  const organization = await ctx.runQuery(internal.organizationBilling._loadOrganization, {
    organizationId,
  });
  if (!organization) return false;
  const { hasActiveTeam, teamTrialEndsAt, isTeamPastDue } = await autumnApi.getSnapshot({
    id: toOrganizationCustomerId(organizationId),
    name: organization.name,
  });
  await ctx.runMutation(internal.organizationBilling._applyTeam, {
    organizationId,
    hasTeam: hasActiveTeam,
    trialEndsAt: teamTrialEndsAt,
    paymentFailed: isTeamPastDue || undefined,
  });
  return hasActiveTeam;
}

export const _refreshTeam = internalAction({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await refreshTeam(ctx, organizationId);
    return null;
  },
});

export const _loadOrganization = internalQuery({
  args: { organizationId: v.string() },
  returns: v.union(v.null(), v.object({ id: v.string(), name: v.string() })),
  handler: async (ctx, { organizationId }) => findOrganization(ctx, organizationId),
});

/** What the caller may do with the organization's billing. Only its owners and admins get past it. */
export const _loadBillingAdmin = internalQuery({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      email: v.string(),
      hasPlan: v.boolean(),
      canStartTrial: v.boolean(),
      seats: v.number(),
    }),
  ),
  handler: async (ctx, { organizationId, userId }) => {
    const member = await findOrganizationMember(ctx, organizationId, userId);
    if (!member || !isOrganizationAdmin(member.role)) return null;
    const organization = await findOrganization(ctx, organizationId);
    const user = await findUser(ctx, userId);
    if (!organization || !user) return null;
    const plan = await findOrganizationPlan(ctx, organizationId);
    return {
      name: organization.name,
      email: user.email,
      hasPlan: plan !== null && plan.endedAt === undefined,
      canStartTrial: await canStartTeamTrial(ctx, organizationId, userId),
      seats: getTeamSeats((await countSeats(ctx, organizationId)).billed),
    };
  },
});

async function requireBillingAdmin(ctx: ProtectedActionCtx, organizationId: string) {
  const admin = await ctx.runQuery(internal.organizationBilling._loadBillingAdmin, {
    organizationId,
    userId: ctx.userId,
  });
  if (!admin) permissionError("manage this organization's billing");
  return admin;
}

/** The organization's plan and what it costs, for the organization page. */
export const getTeamBilling = protectedQuery({
  args: { organizationId: v.string() },
  handler: async (ctx, { organizationId }) => {
    const member = await findOrganizationMember(ctx, organizationId, ctx.userId);
    if (!member) return null;
    const plan = await findOrganizationPlan(ctx, organizationId);
    const isActive = plan !== null && plan.endedAt === undefined;
    const { billed } = await countSeats(ctx, organizationId);
    const state = await getOrganizationPlanState(ctx, organizationId);
    const canStart = !isActive && isNewPricingLive();
    return {
      plan: isActive ? plan.plan : null,
      isSubscribed: isActive && plan.isSubscribed === true,
      /** When a plan that ended turns the projects read-only. */
      readOnlyAt:
        plan?.endedAt === undefined
          ? null
          : state.inGracePeriod
            ? plan.endedAt + GRACE_PERIOD_MS
            : plan.endedAt,
      trialEndsAt: state.isTrial ? (plan?.trialEndsAt ?? null) : null,
      trialDays:
        canStart && (await canStartTeamTrial(ctx, organizationId, ctx.userId)) ? PRO_TRIAL_DAYS : 0,
      canStart,
      canManage: isOrganizationAdmin(member.role),
      people: billed,
      minimumPeople: TEAM_MIN_PEOPLE,
      pricePerPersonUsd: TEAM_PRICE_PER_PERSON_USD,
      monthlyPriceUsd: getTeamMonthlyPrice(billed),
    };
  },
});

/** Returns a checkout link, or null when the organization has the plan already. */
export const startTeam = protectedAction({
  args: { organizationId: v.string() },
  returns: v.object({ url: v.union(v.string(), v.null()) }),
  handler: async (ctx, { organizationId }): Promise<{ url: string | null }> => {
    await checkRateLimit(ctx, "write");
    const admin = await requireBillingAdmin(ctx, organizationId);
    if (!isNewPricingLive()) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "The Team plan isn't available yet",
        severity: ErrorSeverity.Low,
      });
    }
    if (admin.hasPlan || (await refreshTeam(ctx, organizationId))) return { url: null };

    const url = await autumnApi.createTeamCheckoutUrl(
      { id: toOrganizationCustomerId(organizationId), name: admin.name, email: admin.email },
      {
        trial: admin.canStartTrial,
        seats: admin.seats,
        returnPath: `/dashboard/organization?organization=${encodeURIComponent(organizationId)}&checkout=done`,
      },
    );
    // Without a link, Autumn charged the card the organization already had.
    if (url === null) await refreshTeam(ctx, organizationId);
    return { url };
  },
});

/** Called when someone returns from checkout, so the page doesn't wait for the webhook. */
export const refreshMyTeam = protectedAction({
  args: { organizationId: v.string() },
  returns: v.object({ hasTeam: v.boolean() }),
  handler: async (ctx, { organizationId }): Promise<{ hasTeam: boolean }> => {
    await checkRateLimit(ctx, "read");
    await requireBillingAdmin(ctx, organizationId);
    return { hasTeam: await refreshTeam(ctx, organizationId) };
  },
});

export const getTeamPortalUrl = protectedAction({
  args: { organizationId: v.string() },
  returns: v.object({ url: v.union(v.string(), v.null()) }),
  handler: async (ctx, { organizationId }): Promise<{ url: string | null }> => {
    await checkRateLimit(ctx, "read");
    await requireBillingAdmin(ctx, organizationId);
    try {
      const url = await autumnApi.createPortalUrl(
        toOrganizationCustomerId(organizationId),
        "/dashboard/organization",
      );
      return { url };
    } catch (error) {
      log.error("Failed to get the Team billing portal", { organizationId, error: String(error) });
      return { url: null };
    }
  },
});

/** Ends the subscription of an organization that was deleted or has no members left. */
export const _cancelTeam = internalAction({
  args: { organizationId: v.string(), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { organizationId, attempt = 1 }) => {
    const customerId = toOrganizationCustomerId(organizationId);
    try {
      if ((await autumnApi.getSnapshot({ id: customerId })).hasActiveTeam) {
        await autumnApi.cancelImmediately(customerId, TEAM_PLAN_ID);
      }
      await ctx.runMutation(internal.organizationBilling._applyTeam, {
        organizationId,
        hasTeam: false,
      });
    } catch (error) {
      if (attempt >= MAX_CANCEL_ATTEMPTS) {
        log.error("Team is still billing and must be cancelled by hand", {
          organizationId,
          error: String(error),
        });
        return null;
      }
      log.warn("Team cancellation failed", { organizationId, attempt, error: String(error) });
      const delayMs = Math.min(60_000 * 2 ** attempt, 6 * 60 * 60 * 1000);
      await ctx.scheduler.runAfter(delayMs, internal.organizationBilling._cancelTeam, {
        organizationId,
        attempt: attempt + 1,
      });
    }
    return null;
  },
});

export const _listSubscribed = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("organizationPlan")
      .paginate({ cursor, numItems: RECONCILE_PAGE_SIZE });
    return {
      organizationIds: page.page
        .filter((plan) => plan.isSubscribed)
        .map((plan) => plan.organizationId),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const _syncSeats = internalMutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await handleMembersChanged(ctx, organizationId);
    return null;
  },
});

/** Daily safety net for missed webhooks and member counts. */
export const _reconcileTeams = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor = null }) => {
    const page: { organizationIds: string[]; isDone: boolean; continueCursor: string } =
      await ctx.runQuery(internal.organizationBilling._listSubscribed, { cursor });
    for (const organizationId of page.organizationIds) {
      try {
        if (await refreshTeam(ctx, organizationId)) {
          await ctx.runMutation(internal.organizationBilling._syncSeats, { organizationId });
        }
      } catch (error) {
        log.warn("Team reconcile failed", { organizationId, error: String(error) });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.organizationBilling._reconcileTeams, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});
