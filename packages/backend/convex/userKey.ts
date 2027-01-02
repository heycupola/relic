import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { findUser, listActiveHeldProjects, listActiveSharesByUser } from "./lib/data";
import {
  createError,
  ErrorCode,
  keysChangedError,
  notFoundError,
  permissionError,
} from "./lib/errors";
import { createLogger } from "./lib/logger";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import {
  EmailKind,
  ErrorSeverity,
  type ProtectedMutationCtx,
  type ProtectedQueryCtx,
} from "./lib/types";
import { deleteUnlockMethods } from "./lib/unlockMethods";
import { passwordResetSource } from "./lib/unlockSchema";
import { RSA_WRAPPED_AES_KEY } from "./lib/vaultSchema";

const log = createLogger("userKey");

/** Time to find the recovery code without being told. */
const RECOVERY_REMINDER_AFTER_MS = 5 * 24 * 60 * 60 * 1000;

export const storeUserKeys = protectedMutation({
  args: {
    publicKey: v.string(),
    encryptedPrivateKey: v.string(),
    salt: v.string(),
  },
  handler: async (
    ctx: ProtectedMutationCtx,
    args: { publicKey: string; encryptedPrivateKey: string; salt: string },
  ) => {
    await checkRateLimit(ctx, "write");

    const user = await ctx.runQuery(components.betterAuth.user.loadUserById, {
      userId: ctx.userId,
    });

    if (user.publicKey || user.encryptedPrivateKey) {
      throw createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "User already has keys. Use updatePassword or rotateUserKeys instead.",
        severity: ErrorSeverity.Medium,
      });
    }

    await ctx.runMutation(components.betterAuth.user.setKeysAndSalt, {
      userId: ctx.userId,
      publicKey: args.publicKey,
      encryptedPrivateKey: args.encryptedPrivateKey,
      salt: args.salt,
    });

    await ctx.runMutation(internal.actionLog._insertActionLog, {
      userId: ctx.userId,
      action: "user.keys_created",
      metadata: {
        reason: "initial_setup",
      },
    });
    await ctx.scheduler.runAfter(RECOVERY_REMINDER_AFTER_MS, internal.reminders._remindRecovery, {
      userId: ctx.userId,
    });

    return { success: true };
  },
});

export const updatePassword = protectedMutation({
  args: {
    newEncryptedPrivateKey: v.string(),
    newSalt: v.string(),
    /** What opened the private key when the current password did not. */
    resetWith: v.optional(passwordResetSource),
    /** The public key of the private key inside. With it, keys that were rotated meanwhile stay. */
    publicKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");

    const user = await ctx.runQuery(components.betterAuth.user.loadUserById, {
      userId: ctx.userId,
    });

    if (!user.publicKey) {
      throw createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "User has no keys yet. Use storeUserKeys instead.",
        severity: ErrorSeverity.Medium,
      });
    }
    if (args.publicKey !== undefined && args.publicKey !== user.publicKey) {
      throw keysChangedError();
    }

    await ctx.runMutation(components.betterAuth.user.setKeysAndSalt, {
      userId: ctx.userId,
      publicKey: user.publicKey,
      encryptedPrivateKey: args.newEncryptedPrivateKey,
      salt: args.newSalt,
    });

    await ctx.runMutation(internal.actionLog._insertActionLog, {
      userId: ctx.userId,
      action: "user.password_changed",
      metadata: {
        reason: "password_update",
        resetWith: args.resetWith,
      },
    });
    await queueEmail(ctx, await findUser(ctx, ctx.userId), {
      kind: EmailKind.PasswordChanged,
      at: Date.now(),
      resetWith: args.resetWith,
    });

    return { success: true };
  },
});

export const rotateUserKeys = protectedMutation({
  args: {
    newPublicKey: v.string(),
    newEncryptedPrivateKey: v.string(),
    newSalt: v.string(),
    rewrappedShares: v.array(
      v.object({
        shareId: v.id("projectShare"),
        newEncryptedProjectKey: v.string(),
      }),
    ),
    rewrappedOwnedProjects: v.array(
      v.object({
        projectId: v.id("project"),
        newEncryptedProjectKey: v.string(),
      }),
    ),
    rewrappedVaultItems: v.optional(
      v.array(v.object({ ref: v.string(), revision: v.number(), wrappedKey: v.string() })),
    ),
  },
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      newPublicKey: string;
      newEncryptedPrivateKey: string;
      newSalt: string;
      rewrappedShares: Array<{ shareId: Id<"projectShare">; newEncryptedProjectKey: string }>;
      rewrappedOwnedProjects: Array<{ projectId: Id<"project">; newEncryptedProjectKey: string }>;
      rewrappedVaultItems?: Array<{ ref: string; revision: number; wrappedKey: string }>;
    },
  ) => {
    await checkRateLimit(ctx, "keyRotation");

    for (const rewrapped of args.rewrappedShares) {
      const share = await ctx.db.get(rewrapped.shareId);

      if (!share) {
        throw notFoundError("share");
      }

      const shareDoc = share as Doc<"projectShare">;
      if (shareDoc.userId !== ctx.userId) {
        throw permissionError("update this share");
      }

      if (shareDoc.revokedAt !== undefined) {
        throw createError({
          code: ErrorCode.INVALID_OPERATION,
          message: `Cannot rewrap revoked share: ${rewrapped.shareId}`,
          severity: ErrorSeverity.High,
          metadata: { shareId: rewrapped.shareId },
        });
      }
    }

    for (const rewrapped of args.rewrappedOwnedProjects) {
      const project = await ctx.db.get(rewrapped.projectId);

      if (!project) {
        throw notFoundError("project");
      }

      const projectDoc = project as Doc<"project">;
      if (projectDoc.ownerId !== ctx.userId) {
        throw permissionError("update this project");
      }
    }

    // Every key wrapped with the old RSA key must be rewrapped, or that project becomes undecryptable.
    // Archived owned projects are optional because older clients never sent them.
    const [activeShares, activeOwnedProjects] = await Promise.all([
      listActiveSharesByUser(ctx, ctx.userId),
      listActiveHeldProjects(ctx, ctx.userId),
    ]);
    const providedShareIds = new Set<string>(args.rewrappedShares.map((s) => s.shareId));
    const providedProjectIds = new Set<string>(args.rewrappedOwnedProjects.map((p) => p.projectId));
    const missingShares = activeShares.filter((s) => !providedShareIds.has(s._id));
    const missingProjects = activeOwnedProjects.filter((p) => !providedProjectIds.has(p._id));

    if (
      missingShares.length > 0 ||
      missingProjects.length > 0 ||
      providedShareIds.size !== args.rewrappedShares.length ||
      providedProjectIds.size !== args.rewrappedOwnedProjects.length
    ) {
      throw createError({
        code: ErrorCode.INVALID_OPERATION,
        message:
          missingShares.length > 0 || missingProjects.length > 0
            ? `Cannot rotate keys: ${missingShares.length + missingProjects.length} project key(s) were not rewrapped. Reload and try again.`
            : "Cannot rotate keys: duplicate entries in request",
        severity: ErrorSeverity.High,
        metadata: {
          missingShareIds: missingShares.map((s) => s._id),
          missingProjectIds: missingProjects.map((p) => p._id),
        },
      });
    }

    // Each private item has its own data key. Old clients can rotate an empty vault only.
    // An edit creates a fresh data key, so the revision must match the one the client opened.
    const replacements = args.rewrappedVaultItems ?? [];
    const byRef = new Map(replacements.map((item) => [item.ref, item]));
    const items = await ctx.db
      .query("vaultItem")
      .withIndex("by_owner_ref", (q) => q.eq("ownerId", ctx.userId))
      .take(replacements.length + 1);
    if (
      items.length !== replacements.length ||
      byRef.size !== items.length ||
      items.some((item) => {
        const next = byRef.get(item.ref);
        return (
          !next ||
          next.revision !== item.revision ||
          next.wrappedKey === item.wrappedKey ||
          !RSA_WRAPPED_AES_KEY.test(next.wrappedKey)
        );
      })
    ) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Cannot rotate keys: rewrap every current vault item with the new key and retry.",
        severity: ErrorSeverity.High,
      });
    }
    for (const item of items) {
      await ctx.db.patch(item._id, { wrappedKey: byRef.get(item.ref)!.wrappedKey });
    }

    await ctx.runMutation(components.betterAuth.user.setKeysAndSalt, {
      userId: ctx.userId,
      publicKey: args.newPublicKey,
      encryptedPrivateKey: args.newEncryptedPrivateKey,
      salt: args.newSalt,
    });
    const removed = await deleteUnlockMethods(ctx, ctx.userId);

    const now = Date.now();
    let sharesUpdatedCount = 0;
    let projectsUpdatedCount = 0;

    for (const rewrapped of args.rewrappedShares) {
      await ctx.db.patch(rewrapped.shareId, {
        encryptedProjectKey: rewrapped.newEncryptedProjectKey,
        updatedAt: now,
      });

      const share = await ctx.db.get(rewrapped.shareId);

      if (!share) {
        throw notFoundError("share");
      }

      const shareDoc = share as Doc<"projectShare">;
      const shareProject = await ctx.db.get(shareDoc.projectId);

      await ctx.runMutation(internal.actionLog._insertActionLog, {
        projectId: shareDoc.projectId,
        projectName: (shareProject as Doc<"project"> | null)?.name,
        userId: ctx.userId,
        action: "share.key_updated",
        metadata: {
          shareId: rewrapped.shareId,
          reason: "user_rsa_key_rotation",
        },
      });

      sharesUpdatedCount++;
    }

    for (const rewrapped of args.rewrappedOwnedProjects) {
      await ctx.db.patch(rewrapped.projectId, {
        encryptedProjectKey: rewrapped.newEncryptedProjectKey,
        updatedAt: now,
      });

      const ownedProject = await ctx.db.get(rewrapped.projectId);

      await ctx.runMutation(internal.actionLog._insertActionLog, {
        projectId: rewrapped.projectId,
        projectName: (ownedProject as Doc<"project"> | null)?.name,
        userId: ctx.userId,
        action: "project.key_rotated",
        metadata: {
          reason: "user_rsa_key_rotation",
        },
      });

      projectsUpdatedCount++;
    }

    await queueEmail(ctx, await findUser(ctx, ctx.userId), {
      kind: EmailKind.PasswordChanged,
      at: now,
      removed: [...new Set(removed)],
    });
    await ctx.runMutation(internal.actionLog._insertActionLog, {
      userId: ctx.userId,
      action: "user.keys_rotated",
      metadata: {
        reason: "user_rsa_key_rotation",
        removedCopies: removed.length,
      },
    });

    log.info("User keys rotated", {
      userId: ctx.userId,
      sharesUpdated: sharesUpdatedCount,
      ownedProjectsUpdated: projectsUpdatedCount,
      removedCopies: removed.length,
    });

    return {
      success: true,
      sharesUpdated: sharesUpdatedCount,
      ownedProjectsUpdated: projectsUpdatedCount,
      /** The recovery code and passkey copies of the old key. The person needs a new code. */
      removedCopies: removed.length,
    };
  },
});

export const hasUserKeys = protectedQuery({
  args: {},
  handler: async (ctx: ProtectedQueryCtx) => {
    const user = await ctx.runQuery(components.betterAuth.user.loadUserById, {
      userId: ctx.userId,
    });

    return { hasKeys: user.publicKey !== undefined && user.encryptedPrivateKey !== undefined };
  },
});
