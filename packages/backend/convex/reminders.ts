import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { autumnApi } from "./lib/autumn";
import { betterAuthAdapter } from "./lib/betterAuthStore";
import { findUser, findUserPlan } from "./lib/data";
import type { EmailOf } from "./lib/emails/data";
import { createLogger } from "./lib/logger";
import { claimNotice, listOrganizationAdmins, queueEmail } from "./lib/notify";
import {
  countSeats,
  findOrganization,
  findOrganizationPlan,
  getOrganizationPlanState,
  toOrganizationCustomerId,
} from "./lib/organizations";
import {
  GRACE_PERIOD_MS,
  getPlanState,
  getTeamMonthlyPrice,
  PLAN_PRICES_USD,
  PRO_YEARLY_PLAN_ID,
  PRO_YEARLY_PRICE_USD,
} from "./lib/plans";
import { EmailKind } from "./lib/types";

const log = createLogger("reminders");

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long before a trial or a grace period ends its reminder goes out. */
const PLAN_REMINDER_MS = 2 * DAY_MS;
const CREDENTIAL_REMINDER_MS = 7 * DAY_MS;
/** Someone who hasn't set up their keys hears from us once, between these ages of the account. */
const SETUP_REMINDER_AFTER_MS = 3 * DAY_MS;
const SETUP_REMINDER_UNTIL_MS = 7 * DAY_MS;
const PAGE_SIZE = 100;
const NOTICE_TTL_MS = 400 * DAY_MS;
const NOTICE_CLEANUP_BATCH = 500;

const trialValidator = v.union(
  v.object({ userId: v.string(), trialEndsAt: v.number() }),
  v.object({ organizationId: v.string(), trialEndsAt: v.number() }),
);

/** Runs every reminder. One that fails doesn't keep the others from going out. */
export const _sendAll = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const steps = {
      trials: () => ctx.runAction(internal.reminders._remindTrials, {}),
      gracePeriods: () => ctx.runMutation(internal.reminders._remindGracePeriods, {}),
      teamGracePeriods: () => ctx.runMutation(internal.reminders._remindTeamGracePeriods, {}),
      credentials: () => ctx.runMutation(internal.reminders._remindCredentials, {}),
      setup: () => ctx.runMutation(internal.reminders._remindSetup, {}),
      cleanup: () => ctx.runMutation(internal.reminders._deleteOldNotices, {}),
    };
    for (const [step, run] of Object.entries(steps)) {
      try {
        await run();
      } catch (error) {
        log.error("Reminder failed", { step, error: String(error) });
      }
    }
    return null;
  },
});

export const _listEndingTrials = internalQuery({
  args: {},
  returns: v.array(trialValidator),
  handler: async (ctx) => {
    const now = Date.now();
    const until = now + PLAN_REMINDER_MS;
    const plans = await ctx.db
      .query("userPlan")
      .withIndex("by_trialEndsAt", (q) => q.gt("trialEndsAt", now).lte("trialEndsAt", until))
      .collect();
    const teams = await ctx.db
      .query("organizationPlan")
      .withIndex("by_trialEndsAt", (q) => q.gt("trialEndsAt", now).lte("trialEndsAt", until))
      .collect();
    return [
      ...plans.map((plan) => ({ userId: plan.userId, trialEndsAt: plan.trialEndsAt! })),
      ...teams
        .filter((team) => team.isSubscribed && team.endedAt === undefined)
        .map((team) => ({ organizationId: team.organizationId, trialEndsAt: team.trialEndsAt! })),
    ];
  },
});

/** Asks Autumn first: a cancelled trial ends without a charge, so its reminder would be wrong. */
export const _remindTrials = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const trial of await ctx.runQuery(internal.reminders._listEndingTrials, {})) {
      try {
        if ("userId" in trial) {
          const loaded = await ctx.runQuery(internal.billing._loadCustomer, {
            userId: trial.userId,
          });
          if (!loaded?.hasPro) continue;
          const snapshot = await autumnApi.getSnapshot(loaded.customer);
          if (!snapshot.hasActivePro || snapshot.isProCancelled) continue;
        } else {
          const snapshot = await autumnApi.getSnapshot({
            id: toOrganizationCustomerId(trial.organizationId),
          });
          if (!snapshot.hasActiveTeam || snapshot.isTeamCancelled) continue;
        }
        await ctx.runMutation(internal.reminders._remindTrial, { trial });
      } catch (error) {
        log.warn("Trial reminder failed", { ...trial, error: String(error) });
      }
    }
    return null;
  },
});

export const _remindTrial = internalMutation({
  args: { trial: trialValidator },
  returns: v.null(),
  handler: async (ctx, { trial }) => {
    const { trialEndsAt } = trial;
    if ("userId" in trial) {
      const user = await findUser(ctx, trial.userId);
      const plan = await findUserPlan(ctx, trial.userId);
      if (!user?.hasPro || plan?.trialEndsAt !== trialEndsAt) return null;
      if (!(await claimNotice(ctx, user._id, `trial-ending:${trialEndsAt}`))) return null;
      const isYearly = plan.subscriptionPlanId === PRO_YEARLY_PLAN_ID;
      await queueEmail(ctx, user, {
        kind: EmailKind.TrialEnding,
        endsAt: trialEndsAt,
        priceUsd: isYearly ? PRO_YEARLY_PRICE_USD : PLAN_PRICES_USD.pro,
        interval: isYearly ? "year" : "month",
      });
      return null;
    }

    const { organizationId } = trial;
    const organization = await findOrganization(ctx, organizationId);
    const plan = await findOrganizationPlan(ctx, organizationId);
    if (!organization || plan?.trialEndsAt !== trialEndsAt) return null;
    const { billed } = await countSeats(ctx, organizationId);
    for (const admin of await listOrganizationAdmins(ctx, organizationId)) {
      const key = `trial-ending:${organizationId}:${trialEndsAt}`;
      if (!(await claimNotice(ctx, admin._id, key))) continue;
      await queueEmail(ctx, admin, {
        kind: EmailKind.TrialEnding,
        endsAt: trialEndsAt,
        priceUsd: getTeamMonthlyPrice(billed),
        interval: "month",
        organizationId,
        organizationName: organization.name,
      });
    }
    return null;
  },
});

export const _remindGracePeriods = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const now = Date.now();
    const page = await ctx.runQuery(betterAuthAdapter.findMany, {
      model: "user",
      where: [
        { field: "planDowngradedAt", operator: "gt", value: now - GRACE_PERIOD_MS },
        {
          field: "planDowngradedAt",
          operator: "lte",
          value: now - GRACE_PERIOD_MS + PLAN_REMINDER_MS,
        },
      ],
      paginationOpts: { numItems: PAGE_SIZE, cursor: cursor ?? null },
    });

    for (const { _id } of page.page) {
      const user = await findUser(ctx, String(_id));
      if (!user?.planDowngradedAt) continue;
      const state = getPlanState(user, now);
      if (!state.inGracePeriod) continue;
      const key = `grace-ending:${user.planDowngradedAt}`;
      if (!(await claimNotice(ctx, user._id, key))) continue;
      await queueEmail(ctx, user, {
        kind: EmailKind.GracePeriodEnding,
        endsAt: user.planDowngradedAt + GRACE_PERIOD_MS,
        readOnlyAfter: state.plan === "none",
      });
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.reminders._remindGracePeriods, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

export const _remindTeamGracePeriods = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const plans = await ctx.db
      .query("organizationPlan")
      .withIndex("by_endedAt", (q) =>
        q
          .gt("endedAt", now - GRACE_PERIOD_MS)
          .lte("endedAt", now - GRACE_PERIOD_MS + PLAN_REMINDER_MS),
      )
      .collect();
    for (const { organizationId, endedAt } of plans) {
      const organization = await findOrganization(ctx, organizationId);
      const state = await getOrganizationPlanState(ctx, organizationId, now);
      if (!organization || endedAt === undefined || !state.inGracePeriod) continue;
      for (const admin of await listOrganizationAdmins(ctx, organizationId)) {
        const key = `grace-ending:${organizationId}:${endedAt}`;
        if (!(await claimNotice(ctx, admin._id, key))) continue;
        await queueEmail(ctx, admin, {
          kind: EmailKind.GracePeriodEnding,
          endsAt: endedAt + GRACE_PERIOD_MS,
          readOnlyAfter: true,
          organizationId,
          organizationName: organization.name,
        });
      }
    }
    return null;
  },
});

/** One that was created to last a week or less needs no reminder that it ends within a week. */
function isLongLived(credential: Pick<Doc<"apiKey">, "createdAt" | "expiresAt">): boolean {
  return credential.expiresAt! - credential.createdAt > CREDENTIAL_REMINDER_MS;
}

export const _remindCredentials = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const until = now + CREDENTIAL_REMINDER_MS;
    const apiKeys = await ctx.db
      .query("apiKey")
      .withIndex("by_expiresAt", (q) => q.gt("expiresAt", now).lte("expiresAt", until))
      .collect();
    const serviceAccounts = await ctx.db
      .query("serviceAccount")
      .withIndex("by_expiresAt", (q) => q.gt("expiresAt", now).lte("expiresAt", until))
      .collect();

    type Credential = EmailOf<EmailKind.CredentialsExpiring>["credentials"][number];
    const byUser = new Map<string, Credential[]>();
    const add = async (userId: string, id: string, credential: Credential) => {
      if (!(await claimNotice(ctx, userId, `credential-expiring:${id}`))) return;
      byUser.set(userId, [...(byUser.get(userId) ?? []), credential]);
    };

    for (const key of apiKeys) {
      if (key.revokedAt !== undefined || !isLongLived(key)) continue;
      const project = key.projectId ? await ctx.db.get(key.projectId) : null;
      if (project?.isArchived) continue;
      await add(key.userId, key._id, {
        type: "api-key",
        name: key.name,
        projectName: project?.name,
        expiresAt: key.expiresAt!,
      });
    }
    for (const account of serviceAccounts) {
      if (account.revokedAt !== undefined || !isLongLived(account)) continue;
      const project = await ctx.db.get(account.projectId);
      if (!project || project.isArchived) continue;
      await add(project.ownerId, account._id, {
        type: "service-account",
        name: account.name,
        projectName: project.name,
        expiresAt: account.expiresAt!,
      });
    }

    for (const [userId, credentials] of byUser) {
      credentials.sort((a, b) => a.expiresAt - b.expiresAt);
      await queueEmail(ctx, await findUser(ctx, userId), {
        kind: EmailKind.CredentialsExpiring,
        credentials,
      });
    }
    return null;
  },
});

export const _remindSetup = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const now = Date.now();
    const page = await ctx.runQuery(betterAuthAdapter.findMany, {
      model: "user",
      where: [
        { field: "createdAt", operator: "gt", value: now - SETUP_REMINDER_UNTIL_MS },
        { field: "createdAt", operator: "lte", value: now - SETUP_REMINDER_AFTER_MS },
      ],
      paginationOpts: { numItems: PAGE_SIZE, cursor: cursor ?? null },
    });

    for (const { _id } of page.page) {
      const user = await findUser(ctx, String(_id));
      if (!user || user.publicKey) continue;
      if (!(await claimNotice(ctx, user._id, "setup"))) continue;
      await queueEmail(ctx, user, { kind: EmailKind.SetupReminder });
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.reminders._remindSetup, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

/**
 * `storeUserKeys` schedules this once for new keys, so accounts that had keys before get nothing.
 * Someone who has another way to open their secrets by then doesn't need it either.
 */
export const _remindRecovery = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const user = await findUser(ctx, userId);
    if (!user?.publicKey || user.banned) return null;
    const other = await ctx.db
      .query("unlockMethod")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (other || !(await claimNotice(ctx, userId, "recovery"))) return null;
    await queueEmail(ctx, user, { kind: EmailKind.RecoveryReminder });
    return null;
  },
});

/** Long after every deadline a notice could be about. */
export const _deleteOldNotices = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("emailNotice")
      .withIndex("by_sentAt", (q) => q.lt("sentAt", Date.now() - NOTICE_TTL_MS))
      .take(NOTICE_CLEANUP_BATCH);
    for (const notice of old) await ctx.db.delete(notice._id);
    return null;
  },
});
