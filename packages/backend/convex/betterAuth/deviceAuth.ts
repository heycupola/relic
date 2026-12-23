import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";

const EXPIRED_CLEANUP_BATCH = 20;

// Production drops the data of a ConvexError thrown inside a component, so clients would only see
// "Server Error". These functions return the failure, and the wrappers in ../deviceAuth.ts throw it.
const decisionResult = v.union(
  v.object({ success: v.literal(true) }),
  v.object({
    error: v.union(v.literal("not_found"), v.literal("expired"), v.literal("already_used")),
  }),
);

const SITE_URL =
  process.env.SITE_URL ||
  (process.env.ENVIRONMENT === "development" ? "http://localhost:3000" : "https://withrelic.com");

function generateSecureDeviceCode(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function generateSecureUserCode(length: number = 8): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const randomBytes = new Uint8Array(length);
  crypto.getRandomValues(randomBytes);

  for (let i = 0; i < length; i++) {
    const byte = randomBytes[i];
    if (byte !== undefined) {
      code += chars[byte % chars.length];
    }
  }

  return code.match(/.{1,4}/g)?.join("-") || code;
}

export const requestDeviceCode = mutation({
  args: {
    clientId: v.optional(v.string()),
    scope: v.optional(v.string()),
  },
  returns: v.object({
    device_code: v.string(),
    user_code: v.string(),
    verification_uri: v.string(),
    verification_uri_complete: v.string(),
    expires_in: v.number(),
    interval: v.number(),
  }),
  handler: async (ctx, args) => {
    const deviceCode = generateSecureDeviceCode();
    const userCode = generateSecureUserCode(8);
    const now = Date.now();
    const expiresIn = 30 * 60 * 1_000;
    const pollingInterval = 5 * 1_000;

    // The daily cron is the main cleanup; trimming a few here keeps the table bounded between runs.
    const expired = await ctx.db
      .query("deviceCode")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(EXPIRED_CLEANUP_BATCH);
    for (const code of expired) {
      await ctx.db.delete(code._id);
    }

    await ctx.db.insert("deviceCode", {
      deviceCode,
      userCode,
      clientId: args.clientId,
      scope: args.scope,
      status: "pending",
      expiresAt: now + expiresIn,
      pollingInterval,
    });

    const verificationUri = `${SITE_URL}/oauth/authorize`;

    return {
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verificationUri,
      verification_uri_complete: `${verificationUri}?user_code=${userCode}`,
      expires_in: Math.floor(expiresIn / 1000),
      interval: Math.floor(pollingInterval / 1000),
    };
  },
});

export const pollDeviceToken = mutation({
  args: {
    device_code: v.string(),
  },
  returns: v.union(
    v.object({
      session_token: v.string(),
      token_type: v.string(),
      expires_in: v.number(),
    }),
    v.object({
      error: v.union(
        v.literal("not_found"),
        v.literal("expired"),
        v.literal("polling_too_fast"),
        v.literal("pending"),
        v.literal("denied"),
        v.literal("user_not_found"),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const deviceCodeEntry = await ctx.db
      .query("deviceCode")
      .withIndex("deviceCode", (q) => q.eq("deviceCode", args.device_code))
      .first();

    if (!deviceCodeEntry) {
      return { error: "not_found" as const };
    }

    const now = Date.now();

    if (now > deviceCodeEntry.expiresAt) {
      await ctx.db.delete(deviceCodeEntry._id);

      return { error: "expired" as const };
    }

    if (deviceCodeEntry.lastPolledAt) {
      const timeSinceLastPoll = now - deviceCodeEntry.lastPolledAt;
      const pollingInterval = deviceCodeEntry.pollingInterval || 5_000;

      if (timeSinceLastPoll < pollingInterval) {
        return { error: "polling_too_fast" as const };
      }
    }

    await ctx.db.patch(deviceCodeEntry._id, {
      lastPolledAt: now,
    });

    if (deviceCodeEntry.status === "pending") {
      return { error: "pending" as const };
    }

    if (deviceCodeEntry.status === "denied") {
      await ctx.db.delete(deviceCodeEntry._id);
      return { error: "denied" as const };
    }

    if (!deviceCodeEntry.userId) {
      return { error: "not_found" as const };
    }

    const user = await ctx.db.get(deviceCodeEntry.userId as Id<"user">);

    if (!user) {
      return { error: "user_not_found" as const };
    }

    await ctx.db.delete(deviceCodeEntry._id);

    const sessionToken = generateSecureDeviceCode();
    const sessionExpiresAt = now + 30 * 24 * 60 * 60 * 1_000;

    await ctx.db.insert("session", {
      token: sessionToken,
      userId: user._id,
      expiresAt: sessionExpiresAt,
      createdAt: now,
      updatedAt: now,
    });

    return {
      session_token: sessionToken,
      token_type: "Bearer",
      expires_in: 30 * 24 * 60 * 60,
    };
  },
});

export const getDeviceCodeInfo = query({
  args: {
    user_code: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      userCode: v.string(),
      clientId: v.optional(v.string()),
      scope: v.optional(v.string()),
      status: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const deviceCodeEntry = await ctx.db
      .query("deviceCode")
      .withIndex("userCode", (q) => q.eq("userCode", args.user_code))
      .first();

    if (!deviceCodeEntry) {
      return null;
    }

    const now = Date.now();
    if (now > deviceCodeEntry.expiresAt) {
      return null;
    }

    return {
      userCode: deviceCodeEntry.userCode,
      clientId: deviceCodeEntry.clientId ?? undefined,
      scope: deviceCodeEntry.scope ?? undefined,
      status: deviceCodeEntry.status,
    };
  },
});

// NOTE: use this as a protected mutation
export const approveDeviceCode = mutation({
  args: {
    user_code: v.string(),
    userId: v.id("user"),
  },
  returns: decisionResult,
  handler: async (ctx, args) => {
    const deviceCodeEntry = await ctx.db
      .query("deviceCode")
      .withIndex("userCode", (q) => q.eq("userCode", args.user_code))
      .first();

    if (!deviceCodeEntry) {
      return { error: "not_found" as const };
    }

    const now = Date.now();
    if (now > deviceCodeEntry.expiresAt) {
      await ctx.db.delete(deviceCodeEntry._id);
      return { error: "expired" as const };
    }

    if (deviceCodeEntry.status !== "pending") {
      return { error: "already_used" as const };
    }

    await ctx.db.patch(deviceCodeEntry._id, {
      userId: args.userId,
      status: "approved",
    });

    return { success: true as const };
  },
});

// NOTE: use this as a protected mutation
export const denyDeviceCode = mutation({
  args: {
    user_code: v.string(),
  },
  returns: decisionResult,
  handler: async (ctx, args: { user_code: string }) => {
    const deviceCodeEntry = await ctx.db
      .query("deviceCode")
      .withIndex("userCode", (q) => q.eq("userCode", args.user_code))
      .first();

    if (!deviceCodeEntry) {
      return { error: "not_found" as const };
    }

    const now = Date.now();
    if (now > deviceCodeEntry.expiresAt) {
      await ctx.db.delete(deviceCodeEntry._id);
      return { error: "expired" as const };
    }

    // An approved code must not be flipped to denied before the CLI collects its session.
    if (deviceCodeEntry.status !== "pending") {
      return { error: "already_used" as const };
    }

    await ctx.db.patch(deviceCodeEntry._id, {
      status: "denied",
    });

    return { success: true as const };
  },
});

export const _cleanupExpiredDeviceCodes = internalMutation({
  args: {},
  returns: v.object({
    success: v.boolean(),
    deleted: v.number(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const expiredCodes = await ctx.db
      .query("deviceCode")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .collect();

    let deleted = 0;
    for (const code of expiredCodes) {
      await ctx.db.delete(code._id);
      deleted++;
    }

    return { success: true, deleted };
  },
});
