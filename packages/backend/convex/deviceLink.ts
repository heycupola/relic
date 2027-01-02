import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { findUser, insertActionLog, loadUser } from "./lib/data";
import { createError, ErrorCode, notFoundError } from "./lib/errors";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import { EmailKind, ErrorSeverity, type ProtectedMutationCtx } from "./lib/types";
import { deviceLinkStatus } from "./lib/unlockSchema";
import type { Doc, Id } from "./_generated/dataModel";

const LIFETIME_MS = 10 * 60 * 1000;
const MAX_PENDING = 5;
const MAX_DEVICE_NAME_LENGTH = 64;
const PURGE_BATCH = 200;
/** SPKI of an RSA-2048 key, 294 bytes. */
const REQUEST_PUBLIC_KEY = /^[A-Za-z0-9+/]{392}$/;
/** An RSA-OAEP block, a dot, and the encrypted private key. */
const SEALED_PRIVATE_KEY = /^[A-Za-z0-9+/]{342}==\.[A-Za-z0-9+/]{1500,2000}={0,2}$/;

function invalid(message: string): never {
  return createError({
    code: ErrorCode.INVALID_ARGUMENTS,
    message,
    severity: ErrorSeverity.Low,
  });
}

/** Asks the account's other devices for the private key. */
export const request = protectedMutation({
  args: { publicKey: v.string(), deviceName: v.string() },
  returns: v.object({ id: v.id("deviceLink"), expiresAt: v.number() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    if (!REQUEST_PUBLIC_KEY.test(args.publicKey)) invalid("The device key is not valid.");
    if (!(await loadUser(ctx, ctx.userId)).publicKey) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "This account has no encryption keys yet, so no other device has them.",
        severity: ErrorSeverity.Low,
      });
    }
    // By code point: half of a surrogate pair is not a string that Convex can store.
    const deviceName = [...args.deviceName.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()]
      .slice(0, MAX_DEVICE_NAME_LENGTH)
      .join("");
    const now = Date.now();
    const rows = await ctx.db
      .query("deviceLink")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .order("asc")
      .collect();
    // An abandoned request must not block the next one, so the oldest makes room.
    const live = rows.filter((row) => row.expiresAt > now);
    const obsolete = [
      ...rows.filter((row) => row.expiresAt <= now),
      ...live.slice(0, Math.max(0, live.length - MAX_PENDING + 1)),
    ];
    for (const row of obsolete) await ctx.db.delete(row._id);
    const expiresAt = now + LIFETIME_MS;
    const id = await ctx.db.insert("deviceLink", {
      userId: ctx.userId,
      deviceName: deviceName || "Unknown device",
      publicKey: args.publicKey,
      status: "pending",
      createdAt: now,
      expiresAt,
    });
    // The queries below compare with the clock, which doesn't refresh a cached result. The deletion
    // does, so an answer can't be read after its time.
    await ctx.scheduler.runAt(expiresAt, internal.deviceLink._expire, { id });
    return { id, expiresAt };
  },
});

/** The state of a request, for the device that made it. Null once it is gone or expired. */
export const get = protectedQuery({
  args: { id: v.id("deviceLink") },
  returns: v.union(
    v.null(),
    v.object({ status: deviceLinkStatus, sealedPrivateKey: v.optional(v.string()) }),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== ctx.userId || row.expiresAt <= Date.now()) return null;
    return { status: row.status, sealedPrivateKey: row.sealedPrivateKey };
  },
});

/** The devices that wait for an answer. Match what the person typed against `publicKey`. */
export const listPending = protectedQuery({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("deviceLink"),
      deviceName: v.string(),
      publicKey: v.string(),
      createdAt: v.number(),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("deviceLink")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .order("desc")
      .take(MAX_PENDING);
    return rows
      .filter((row) => row.status === "pending" && row.expiresAt > now)
      .map((row) => ({
        id: row._id,
        deviceName: row.deviceName,
        publicKey: row.publicKey,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      }));
  },
});

async function loadPending(
  ctx: ProtectedMutationCtx,
  id: Id<"deviceLink">,
): Promise<Doc<"deviceLink">> {
  const row = await ctx.db.get(id);
  if (!row || row.userId !== ctx.userId || row.expiresAt <= Date.now()) {
    throw notFoundError("request");
  }
  if (row.status !== "pending") {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message: "This request was already answered.",
      severity: ErrorSeverity.Low,
    });
  }
  return row;
}

export const approve = protectedMutation({
  args: { id: v.id("deviceLink"), sealedPrivateKey: v.string() },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    if (!SEALED_PRIVATE_KEY.test(args.sealedPrivateKey)) {
      invalid("The encrypted key has an unexpected format.");
    }
    const row = await loadPending(ctx, args.id);
    await ctx.db.patch(row._id, { status: "approved", sealedPrivateKey: args.sealedPrivateKey });
    await insertActionLog(ctx, {
      userId: ctx.userId,
      action: "user.device_unlocked",
      metadata: { deviceName: row.deviceName },
    });
    await queueEmail(ctx, await findUser(ctx, ctx.userId), {
      kind: EmailKind.DeviceUnlocked,
      deviceName: row.deviceName,
      at: Date.now(),
    });
    return { success: true };
  },
});

export const deny = protectedMutation({
  args: { id: v.id("deviceLink") },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const row = await loadPending(ctx, args.id);
    await ctx.db.patch(row._id, { status: "denied" });
    return { success: true };
  },
});

/** Deletes a request once its device has the key, or when the person cancels. */
export const finish = protectedMutation({
  args: { id: v.id("deviceLink") },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const row = await ctx.db.get(args.id);
    if (row && row.userId === ctx.userId) await ctx.db.delete(row._id);
    return { success: true };
  },
});

export const _expire = internalMutation({
  args: { id: v.id("deviceLink") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
    return null;
  },
});

/** A safety net for `_expire`. */
export const _purgeExpired = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("deviceLink")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
      .take(PURGE_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.deviceLink._purgeExpired, {});
    }
    return { deleted: rows.length };
  },
});
