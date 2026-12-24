import { v } from "convex/values";
import { components } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { assertPlanAllowsWrites } from "./lib/access";
import { findMemberPlan } from "./lib/organizations";
import { loadUser } from "./lib/data";
import { createError, ErrorCode, permissionError } from "./lib/errors";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity, type ProtectedMutationCtx, type ProtectedQueryCtx } from "./lib/types";
import { RSA_WRAPPED_AES_KEY } from "./lib/vaultSchema";

// Each item can carry up to 256 KiB of ciphertext, so a page stays well under Convex's read and
// return-size limits.
const VAULT_PAGE_SIZE = 25;
const MAX_CIPHERTEXT_LENGTH = 262_144;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const vaultItemValidator = v.object({
  ref: v.string(),
  revision: v.number(),
  updatedAt: v.number(),
  ciphertext: v.string(),
  wrappedKey: v.string(),
});

type VaultItem = {
  ref: string;
  revision: number;
  updatedAt: number;
  ciphertext: string;
  wrappedKey: string;
};

// Messages name the rejected field, never its value.
function invalidArgument(field: string): never {
  createError({
    code: ErrorCode.INVALID_ARGUMENTS,
    message: `Invalid vault item ${field}`,
    severity: ErrorSeverity.Low,
  });
}

function itemNotFound(): never {
  createError({
    code: ErrorCode.SECRET_NOT_FOUND,
    message: "Vault item not found",
    severity: ErrorSeverity.Low,
  });
}

function revisionConflict(currentRevision: number): never {
  createError({
    code: ErrorCode.INVALID_RESOURCE_STATE,
    message: "Vault item was changed elsewhere. Reload and try again.",
    severity: ErrorSeverity.Low,
    metadata: { currentRevision },
  });
}

function assertRef(ref: string) {
  if (!UUID_V4.test(ref)) invalidArgument("reference");
}

function assertExpectedRevision(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0) invalidArgument("revision");
}

function assertCiphertext(ciphertext: string) {
  if (
    ciphertext.length === 0 ||
    ciphertext.length > MAX_CIPHERTEXT_LENGTH ||
    ciphertext.length % 4 !== 0 ||
    !BASE64.test(ciphertext)
  ) {
    invalidArgument("ciphertext");
  }
}

function assertWrappedKey(wrappedKey: string) {
  if (!RSA_WRAPPED_AES_KEY.test(wrappedKey)) invalidArgument("wrapped key");
}

function toItem(doc: Doc<"vaultItem">): VaultItem {
  return {
    ref: doc.ref,
    revision: doc.revision,
    updatedAt: doc.updatedAt,
    ciphertext: doc.ciphertext,
    wrappedKey: doc.wrappedKey,
  };
}

async function loadOwnItem(
  ctx: ProtectedQueryCtx | ProtectedMutationCtx,
  ref: string,
): Promise<Doc<"vaultItem"> | null> {
  return await ctx.db
    .query("vaultItem")
    .withIndex("by_owner_ref", (q) => q.eq("ownerId", ctx.userId).eq("ref", ref))
    .unique();
}

export const list = protectedQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    items: v.array(vaultItemValidator),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx: ProtectedQueryCtx, args: { cursor: string | null }) => {
    const result = await ctx.db
      .query("vaultItem")
      .withIndex("by_owner_ref", (q) => q.eq("ownerId", ctx.userId))
      .paginate({ cursor: args.cursor, numItems: VAULT_PAGE_SIZE });

    return {
      items: result.page.map(toItem),
      cursor: result.isDone ? null : result.continueCursor,
    };
  },
});

export const get = protectedQuery({
  args: { ref: v.string() },
  returns: v.union(vaultItemValidator, v.null()),
  handler: async (ctx: ProtectedQueryCtx, args: { ref: string }) => {
    assertRef(args.ref);

    const doc = await loadOwnItem(ctx, args.ref);
    return doc ? toItem(doc) : null;
  },
});

export const put = protectedMutation({
  args: {
    ref: v.string(),
    expectedRevision: v.number(),
    ownerId: v.string(),
    publicKey: v.string(),
    ciphertext: v.string(),
    wrappedKey: v.string(),
  },
  returns: v.object({ revision: v.number(), updatedAt: v.number() }),
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      ref: string;
      expectedRevision: number;
      ownerId: string;
      publicKey: string;
      ciphertext: string;
      wrappedKey: string;
    },
  ) => {
    await checkRateLimit(ctx, "write");

    assertRef(args.ref);
    assertExpectedRevision(args.expectedRevision);
    assertCiphertext(args.ciphertext);
    assertWrappedKey(args.wrappedKey);

    if (args.ownerId !== ctx.userId) {
      permissionError("write to another user's vault");
    }
    if (!(await findMemberPlan(ctx, ctx.userId))) {
      assertPlanAllowsWrites(await loadUser(ctx, ctx.userId));
    }

    // A client still holding a rotated-out key pair must not write items it can no longer open.
    const user = await ctx.runQuery(components.betterAuth.user.loadUserById, {
      userId: ctx.userId,
    });
    if (!user.publicKey || user.publicKey !== args.publicKey) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Vault key does not match your current key. Reload and try again.",
        severity: ErrorSeverity.Medium,
      });
    }

    const existing = await loadOwnItem(ctx, args.ref);
    const updatedAt = Date.now();

    if (args.expectedRevision === 0) {
      if (existing) revisionConflict(existing.revision);

      await ctx.db.insert("vaultItem", {
        ownerId: ctx.userId,
        ref: args.ref,
        revision: 1,
        updatedAt,
        ciphertext: args.ciphertext,
        wrappedKey: args.wrappedKey,
      });

      return { revision: 1, updatedAt };
    }

    if (!existing) itemNotFound();
    if (existing.revision !== args.expectedRevision) revisionConflict(existing.revision);

    const revision = existing.revision + 1;
    await ctx.db.patch(existing._id, {
      revision,
      updatedAt,
      ciphertext: args.ciphertext,
      wrappedKey: args.wrappedKey,
    });

    return { revision, updatedAt };
  },
});

export const remove = protectedMutation({
  args: { ref: v.string(), expectedRevision: v.number() },
  returns: v.object({ success: v.literal(true) }),
  handler: async (ctx: ProtectedMutationCtx, args: { ref: string; expectedRevision: number }) => {
    await checkRateLimit(ctx, "delete");

    assertRef(args.ref);
    assertExpectedRevision(args.expectedRevision);

    const existing = await loadOwnItem(ctx, args.ref);
    if (!existing) itemNotFound();
    if (existing.revision !== args.expectedRevision) revisionConflict(existing.revision);

    await ctx.db.delete(existing._id);

    return { success: true as const };
  },
});
