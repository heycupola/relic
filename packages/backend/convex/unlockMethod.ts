import { type Infer, v } from "convex/values";
import { components } from "./_generated/api";
import { findUser, insertActionLog } from "./lib/data";
import { createError, ErrorCode, keysChangedError } from "./lib/errors";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import { EmailKind, ErrorSeverity, type ProtectedMutationCtx } from "./lib/types";
import { DEFAULT_PASSKEY_NAME, findOwnPasskey } from "./lib/unlockMethods";
import { unlockMethodKind } from "./lib/unlockSchema";

const MAX_PASSKEYS = 20;
const MAX_CREDENTIAL_ID_LENGTH = 1400;
/** 16 bytes, and the PKCS8 form of an RSA-2048 key with IV and tag, both as base64. */
const SALT = /^[A-Za-z0-9+/]{22}==$/;
const WRAPPED_PRIVATE_KEY = /^[A-Za-z0-9+/]{1500,2000}={0,2}$/;

const copyArgs = {
  publicKey: v.string(),
  salt: v.string(),
  wrappedPrivateKey: v.string(),
};
const copyValidator = v.object(copyArgs);

function invalid(message: string): never {
  return createError({
    code: ErrorCode.INVALID_ARGUMENTS,
    message,
    severity: ErrorSeverity.Low,
  });
}

async function assertCurrentCopy(
  ctx: ProtectedMutationCtx,
  copy: Infer<typeof copyValidator>,
): Promise<void> {
  if (!SALT.test(copy.salt) || !WRAPPED_PRIVATE_KEY.test(copy.wrappedPrivateKey)) {
    invalid("The encrypted key has an unexpected format.");
  }
  const user = await ctx.runQuery(components.betterAuth.user.loadUserById, { userId: ctx.userId });
  if (!user.publicKey || user.publicKey !== copy.publicKey) keysChangedError();
}

async function notifyRecoveryCodeChanged(
  ctx: ProtectedMutationCtx,
  change: "created" | "replaced" | "removed",
): Promise<void> {
  await insertActionLog(ctx, { userId: ctx.userId, action: `user.recovery_code_${change}` });
  await queueEmail(ctx, await findUser(ctx, ctx.userId), {
    kind: EmailKind.RecoveryCodeChanged,
    change,
    at: Date.now(),
  });
}

/** The ways to open the account's private key besides its password, with their encrypted copies. */
export const list = protectedQuery({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("unlockMethod"),
      kind: unlockMethodKind,
      publicKey: v.string(),
      salt: v.string(),
      wrappedPrivateKey: v.string(),
      credentialId: v.optional(v.string()),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("unlockMethod")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .take(MAX_PASSKEYS + 1);
    return rows.map(({ _id, _creationTime, userId: _userId, ...row }) => ({ id: _id, ...row }));
  },
});

/** Saves a recovery code's copy. An account has one code, so an older one stops working. */
export const saveRecoveryCode = protectedMutation({
  args: copyArgs,
  returns: v.object({ id: v.id("unlockMethod"), replaced: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    await assertCurrentCopy(ctx, args);
    const rows = await ctx.db
      .query("unlockMethod")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .collect();
    const older = rows.filter((row) => row.kind === "recovery_code");
    for (const row of older) await ctx.db.delete(row._id);
    const id = await ctx.db.insert("unlockMethod", {
      userId: ctx.userId,
      kind: "recovery_code",
      publicKey: args.publicKey,
      salt: args.salt,
      wrappedPrivateKey: args.wrappedPrivateKey,
      createdAt: Date.now(),
    });
    const replaced = older.length > 0;
    await notifyRecoveryCodeChanged(ctx, replaced ? "replaced" : "created");
    return { id, replaced };
  },
});

/** Lets one of the account's sign-in passkeys open the private key too. */
export const savePasskey = protectedMutation({
  args: { ...copyArgs, credentialId: v.string() },
  returns: v.object({ id: v.id("unlockMethod") }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    if (!args.credentialId || args.credentialId.length > MAX_CREDENTIAL_ID_LENGTH) {
      invalid("The passkey has an unexpected format.");
    }
    await assertCurrentCopy(ctx, args);
    const passkey = await findOwnPasskey(ctx, ctx.userId, args.credentialId);
    if (!passkey) return invalid("This passkey isn't in your account. Add it first.");
    const rows = await ctx.db
      .query("unlockMethod")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .collect();
    const older = rows.filter((row) => row.credentialId === args.credentialId);
    const others = rows.filter((row) => row.kind === "passkey").length - older.length;
    if (others >= MAX_PASSKEYS) {
      invalid(`At most ${MAX_PASSKEYS} passkeys can open your secrets. Remove one first.`);
    }
    for (const row of older) await ctx.db.delete(row._id);
    const id = await ctx.db.insert("unlockMethod", {
      userId: ctx.userId,
      kind: "passkey",
      publicKey: args.publicKey,
      salt: args.salt,
      wrappedPrivateKey: args.wrappedPrivateKey,
      credentialId: args.credentialId,
      createdAt: Date.now(),
    });
    await insertActionLog(ctx, {
      userId: ctx.userId,
      action: "user.passkey_unlock_added",
      metadata: { passkeyName: passkey.name },
    });
    await queueEmail(ctx, await findUser(ctx, ctx.userId), {
      kind: EmailKind.PasskeyUnlockAdded,
      name: passkey.name,
      at: Date.now(),
    });
    return { id };
  },
});

export const remove = protectedMutation({
  args: { id: v.id("unlockMethod") },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "delete");
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== ctx.userId) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "This was already removed. Reload to see what is left.",
        severity: ErrorSeverity.Low,
      });
    }
    await ctx.db.delete(row._id);
    if (row.kind === "recovery_code") {
      await notifyRecoveryCodeChanged(ctx, "removed");
    } else {
      const passkey = await findOwnPasskey(ctx, ctx.userId, row.credentialId ?? "");
      await insertActionLog(ctx, {
        userId: ctx.userId,
        action: "user.passkey_unlock_removed",
        metadata: { passkeyName: passkey?.name ?? DEFAULT_PASSKEY_NAME },
      });
    }
    return { success: true };
  },
});
