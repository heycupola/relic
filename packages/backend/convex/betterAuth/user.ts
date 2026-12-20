import { v } from "convex/values";
import { doc } from "convex-helpers/validators";
import { notFoundError } from "../lib/errors";
import { GRACE_PERIOD_MS } from "../lib/plans";
import { EmailKind } from "../lib/types";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, mutation, query } from "./_generated/server";
import schema from "./schema";

export const loadUserById = query({
  args: { userId: v.id("user") },
  returns: doc(schema, "user"),
  handler: async (ctx: QueryCtx, args) => {
    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw notFoundError("user");
    }

    return user;
  },
});

export const loadUserByEmail = query({
  args: { email: v.string() },
  returns: v.union(doc(schema, "user"), v.null()),
  handler: async (ctx: QueryCtx, args) => {
    const user = await ctx.db
      .query("user")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();

    return user || null;
  },
});

export const upgradeToPro = mutation({
  args: {
    userId: v.id("user"),
  },
  returns: v.object({
    success: v.boolean(),
    user: doc(schema, "user"),
  }),
  handler: async (ctx: MutationCtx, args) => {
    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw notFoundError("user");
    }

    await ctx.db.patch(args.userId, {
      hasPro: true,
      planDowngradedAt: undefined,
      gracePeriodEmailSent: undefined,
      accessRestrictedEmailSent: undefined,
      updatedAt: Date.now(),
    });

    user.hasPro = true;
    user.planDowngradedAt = undefined;

    return { success: true, user };
  },
});

export const downgradeToFree = mutation({
  args: {
    userId: v.id("user"),
  },
  returns: v.object({
    success: v.boolean(),
    user: doc(schema, "user"),
  }),
  handler: async (ctx: MutationCtx, args) => {
    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw notFoundError("user");
    }

    const now = Date.now();
    await ctx.db.patch(args.userId, {
      hasPro: false,
      planDowngradedAt: now,
      gracePeriodEmailSent: undefined,
      accessRestrictedEmailSent: undefined,
      updatedAt: Date.now(),
    });

    // NOTE: these are for returned user value
    user.hasPro = false;
    user.planDowngradedAt = now;

    return { success: true, user };
  },
});

export const setKeysAndSalt = mutation({
  args: {
    userId: v.id("user"),
    publicKey: v.string(),
    encryptedPrivateKey: v.string(),
    salt: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
  }),
  handler: async (ctx: MutationCtx, args) => {
    await ctx.db.patch(args.userId, {
      publicKey: args.publicKey,
      encryptedPrivateKey: args.encryptedPrivateKey,
      updatedAt: Date.now(),
      keysUpdatedAt: Date.now(),
      salt: args.salt,
    });

    return { success: true };
  },
});

export const updateUserAfterEmailSent = mutation({
  args: {
    userId: v.id("user"),
    emailKind: v.union(
      v.literal(EmailKind.AccessRestricted),
      v.literal(EmailKind.CollaboratorAdded),
      v.literal(EmailKind.GracePeriodStarted),
      v.literal(EmailKind.PlanUpgraded),
      v.literal(EmailKind.Welcome),
    ),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    if (args.emailKind === EmailKind.AccessRestricted) {
      await ctx.db.patch(args.userId, {
        accessRestrictedEmailSent: true,
        updatedAt: Date.now(),
      });
    } else if (args.emailKind === EmailKind.GracePeriodStarted) {
      await ctx.db.patch(args.userId, {
        gracePeriodEmailSent: true,
        updatedAt: Date.now(),
      });
    }

    // NOTE: we're not gonna handle welcome and plan upgraded for now

    return { success: true };
  },
});

export const loadUsersToRestrict = query({
  args: {},
  returns: v.object({ success: v.boolean(), usersToRestrict: v.array(doc(schema, "user")) }),
  handler: async (ctx, _args) => {
    const cutoff = Date.now() - GRACE_PERIOD_MS;

    const downgraded = await ctx.db
      .query("user")
      .withIndex("by_planDowngradedAt", (q) =>
        q.gte("planDowngradedAt", 0).lte("planDowngradedAt", cutoff),
      )
      .collect();

    const usersToRestrict = downgraded.filter(
      (user) => !user.hasPro && user.accessRestrictedEmailSent !== true,
    );

    return { success: true, usersToRestrict };
  },
});

/** Users whose stored plan could be stale: paying users (paged) and, on the first page, anyone in a grace period. */
export const loadPlanReconcileCandidates = query({
  args: { cursor: v.union(v.string(), v.null()), numItems: v.number() },
  returns: v.object({
    userIds: v.array(v.string()),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { cursor, numItems }) => {
    const page = await ctx.db
      .query("user")
      .withIndex("by_hasPro", (q) => q.eq("hasPro", true))
      .paginate({ cursor, numItems });

    const userIds = page.page.map((user) => user._id as string);

    if (cursor === null) {
      const inGrace = await ctx.db
        .query("user")
        .withIndex("by_planDowngradedAt", (q) =>
          q.gt("planDowngradedAt", Date.now() - GRACE_PERIOD_MS),
        )
        .collect();
      for (const user of inGrace) {
        if (!user.hasPro) userIds.push(user._id);
      }
    }

    return { userIds, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

export const markAccessRestrictedEmailSent = mutation({
  args: { userId: v.id("user") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { accessRestrictedEmailSent: true, updatedAt: Date.now() });
    return null;
  },
});

export const markOnboardingCompleted = mutation({
  args: {
    userId: v.id("user"),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { hasCompletedOnboarding: true, updatedAt: Date.now() });

    return {
      success: true,
    };
  },
});

export const _loadUserById = internalQuery({
  args: { userId: v.id("user") },
  returns: v.union(v.null(), doc(schema, "user")),
  handler: async (ctx: QueryCtx, args) => {
    return await ctx.db.get(args.userId);
  },
});

export const deleteUserAndAuthRecords = mutation({
  args: {
    userId: v.id("user"),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx: MutationCtx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) {
      throw notFoundError("user");
    }

    const sessions = await ctx.db
      .query("session")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    for (const session of sessions) {
      await ctx.db.delete(session._id);
    }

    const accounts = await ctx.db
      .query("account")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    for (const account of accounts) {
      await ctx.db.delete(account._id);
    }

    const passkeys = await ctx.db
      .query("passkey")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    for (const passkey of passkeys) {
      await ctx.db.delete(passkey._id);
    }

    const verifications = await ctx.db
      .query("verification")
      .withIndex("identifier", (q) => q.eq("identifier", user.email))
      .collect();
    for (const verification of verifications) {
      await ctx.db.delete(verification._id);
    }

    const deviceCodes = await ctx.db
      .query("deviceCode")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .collect();
    for (const deviceCode of deviceCodes) {
      await ctx.db.delete(deviceCode._id);
    }

    await ctx.db.delete(args.userId);

    return { success: true };
  },
});
