import { v } from "convex/values";
import { doc } from "convex-helpers/validators";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { requestUsageSync } from "./billing";
import { invalidateProjectCache } from "./environment";
import {
  assertOrganizationCanWrite,
  assertProjectAccess,
  assertProjectManager,
  canEditProject,
  canFindUser,
  canManageProject,
  getProjectRole,
  getProjectPlanState,
  isProjectAccessible,
  isUnlockedByOwnerPlan,
  NO_ACCOUNT_ID,
} from "./lib/access";
import {
  findActiveShare,
  findUser,
  getProjectOrThrow,
  insertActionLog,
  listActiveSharesByProject,
  listActiveSharesByUser,
  loadUser,
  type User,
} from "./lib/data";
import {
  alreadyExistsError,
  createError,
  ErrorCode,
  notFoundError,
  permissionError,
} from "./lib/errors";
import { isEmailAddress, UNKNOWN_MEMBER_MESSAGE, unknownRecipientMessage } from "./lib/helpers";
import { createLogger } from "./lib/logger";
import { projectAccessRoleValidator } from "./lib/organizationSchema";
import { findOrganization, findOrganizationMember, isOrganizationAdmin } from "./lib/organizations";
import { inferValueChangedAt } from "./lib/rotation";
import { loadKeyRotationTimestamps } from "./lib/rotationData";
import { protectedAction, protectedMutation, protectedQuery } from "./lib/middleware";
import {
  ADD_ON_PRICES_USD,
  getPlanState,
  isNewPricingLive,
  MAX_SERVICE_ACCOUNTS_PER_PROJECT,
  PLANS,
  paidSharesFor,
} from "./lib/plans";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import { EmailKind, ErrorSeverity } from "./lib/types";
import { createCheckoutUrlSafely } from "./project";
import schema from "./schema";
import { rotateProjectHistory } from "./secretHistory";
import { countActiveServiceAccounts } from "./serviceAccount";

const log = createLogger("projectShare");

function userCache(ctx: Pick<QueryCtx, "db" | "runQuery">) {
  const cache = new Map<string, Promise<User | null>>();
  return (userId: string) => {
    let pending = cache.get(userId);
    if (!pending) {
      pending = findUser(ctx, userId);
      cache.set(userId, pending);
    }
    return pending;
  };
}

async function loadShareOrThrow(ctx: Pick<QueryCtx, "db">, shareId: Id<"projectShare">) {
  const share = await ctx.db.get(shareId);
  if (!share) notFoundError("share");
  return share;
}

function assertNotRevoked(share: Doc<"projectShare">) {
  if (share.revokedAt !== undefined) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message: "Share is already revoked",
      severity: ErrorSeverity.Medium,
    });
  }
}

/** Someone who gets access from the organization would be offered the key again right away. */
async function assertNotGrantedByOrganization(
  ctx: Pick<QueryCtx, "runQuery">,
  project: Doc<"project">,
  userId: string,
) {
  if (project.organizationId === undefined) return;
  const member = await findOrganizationMember(ctx, project.organizationId, userId);
  if (!member) return;
  if (isOrganizationAdmin(member.role)) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message:
        "Organization owners and admins have access to every project. Change their role in the organization first.",
      severity: ErrorSeverity.Medium,
    });
  }
  if ((project.organizationAccess ?? "none") !== "none") {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message:
        "Everyone in the organization has access to this project. Turn that off for the project first.",
      severity: ErrorSeverity.Medium,
    });
  }
}

async function notifyRemoved(
  ctx: MutationCtx,
  project: Doc<"project">,
  removed: User | null,
  actorId: string,
) {
  if (removed?._id === actorId) return;
  const actor = await findUser(ctx, actorId);
  await queueEmail(ctx, removed, {
    kind: EmailKind.AccessRemoved,
    actorName: actor?.name || actor?.email,
    projectName: project.name,
  });
}

async function revokeAndCount(ctx: MutationCtx, share: Doc<"projectShare">) {
  const now = Date.now();
  await ctx.db.patch(share._id, { revokedAt: now, updatedAt: now });
  const remaining = (await listActiveSharesByProject(ctx, share.projectId)).length;
  await ctx.db.patch(share.projectId, { shareUsageCount: remaining });
  return remaining;
}

export const _getShareLimits = internalQuery({
  args: { userId: v.string(), projectId: v.id("project") },
  handler: async (ctx, { userId, projectId }) => {
    const project = await getProjectOrThrow(ctx, projectId);
    await assertProjectAccess({ ...ctx, userId }, project);

    const totalSharesCount = (await listActiveSharesByProject(ctx, projectId)).length;
    // Null for those who can't list the service accounts of the project.
    const serviceAccounts = canManageProject(await getProjectRole(ctx, project, userId))
      ? {
          used: await countActiveServiceAccounts(ctx, projectId),
          limit: MAX_SERVICE_ACCOUNTS_PER_PROJECT,
        }
      : null;
    if (project.organizationId !== undefined) {
      // Members are paid for by the organization, so there is always room for one more here.
      const plan = await getProjectPlanState(ctx, project);
      return {
        hasPro: plan?.isPro ?? false,
        canPurchaseShares: false,
        freeShareLimit: totalSharesCount + 1,
        purchasedSharesCount: 0,
        totalSharesCount,
        unusedShares: 1,
        serviceAccounts,
      };
    }

    const owner = await loadUser(ctx, project.ownerId);
    const { isPro, limits } = getPlanState(owner);
    const included = (isPro ? limits : isNewPricingLive() ? PLANS.pro : PLANS.legacyPro)
      .includedSharesPerProject;

    return {
      hasPro: isPro,
      canPurchaseShares: isPro ? limits.canPurchaseShares : !isNewPricingLive(),
      freeShareLimit: included,
      purchasedSharesCount: isPro ? paidSharesFor(totalSharesCount, limits) : 0,
      totalSharesCount,
      unusedShares: isPro ? Math.max(0, included - totalSharesCount) : 0,
      serviceAccounts,
    };
  },
});

export const getShareLimits = protectedAction({
  args: { projectId: v.id("project") },
  handler: async (
    ctx,
    { projectId },
  ): Promise<{
    hasPro: boolean;
    freeShareLimit: number;
    purchasedSharesCount: number;
    totalSharesCount: number;
    unusedShares: number;
    serviceAccounts: { used: number; limit: number } | null;
  }> => {
    return await ctx.runQuery(internal.projectShare._getShareLimits, {
      userId: ctx.userId,
      projectId,
    });
  },
});

type ShareGateResult =
  | { success: true; shareId: Id<"projectShare"> }
  | { success: false; requiresProPlan: true; message: string }
  | { success: false; requiresConfirmation: true; freeLimit: number; message: string };

type ShareProjectResult =
  | Exclude<ShareGateResult, { requiresProPlan: true }>
  | { success: false; requiresProPlan: true; message: string; checkoutUrl: string | null };

export const _shareProject = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("project"),
    userEmail: v.string(),
    encryptedProjectKey: v.string(),
    confirmPayment: v.boolean(),
    role: v.optional(projectAccessRoleValidator),
  },
  handler: async (ctx, args): Promise<ShareGateResult> => {
    const actor = { ...ctx, userId: args.userId };
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(actor, project);
    await assertProjectManager(actor, project, "share this project");
    const { organizationId } = project;
    if (organizationId !== undefined) await assertOrganizationCanWrite(ctx, organizationId);
    if (args.role === "editor" && organizationId === undefined) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Only an organization's project can have editors",
        severity: ErrorSeverity.Medium,
      });
    }

    // Free users get the upgrade prompt before any payload validation, so clients can probe with an empty key.
    const owner = await loadUser(ctx, args.userId);
    const { limits } = getPlanState(owner);
    if (organizationId === undefined && !limits.canShare) {
      return {
        success: false as const,
        requiresProPlan: true as const,
        message: "Pro plan required to share projects",
      };
    }

    const email = args.userEmail.trim();
    if (!isEmailAddress(email)) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Invalid email address format",
        severity: ErrorSeverity.Medium,
      });
    }

    if (!args.encryptedProjectKey.trim()) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Encrypted project key is required to share a project",
        severity: ErrorSeverity.High,
      });
    }

    const target: User | null = await ctx.runQuery(components.betterAuth.user.loadUserByEmail, {
      email,
    });

    // One answer for all three, so this can't be used to enumerate accounts. Every check that
    // tells one person from another comes after it.
    const canFind = await canFindUser(ctx, owner, target?._id ?? NO_ACCOUNT_ID);
    if (!target?.publicKey || !canFind) {
      createError({
        code: ErrorCode.USER_NOT_FOUND,
        message:
          organizationId === undefined
            ? unknownRecipientMessage(owner.email)
            : UNKNOWN_MEMBER_MESSAGE,
        severity: ErrorSeverity.Medium,
      });
    }
    if (target._id === project.ownerId && target._id !== args.userId) {
      alreadyExistsError("share", ErrorSeverity.Medium);
    }
    if (target._id === args.userId) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Cannot share project with yourself",
        severity: ErrorSeverity.Medium,
      });
    }
    if (await findActiveShare(ctx, project._id, target._id)) {
      alreadyExistsError("share", ErrorSeverity.Medium);
    }

    if (
      organizationId !== undefined &&
      !(await findOrganizationMember(ctx, organizationId, target._id))
    ) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "This person isn't in the organization yet. Invite them to it first.",
        severity: ErrorSeverity.Medium,
      });
    }

    const activeCount = (await listActiveSharesByProject(ctx, project._id)).length;
    const isPaidShare =
      organizationId === undefined && activeCount >= limits.includedSharesPerProject;

    if (isPaidShare && !limits.canPurchaseShares) {
      createError({
        code: ErrorCode.PROJECT_SHARES_LIMIT_REACHED,
        message: `Pro includes ${limits.includedSharesPerProject} collaborators per project. Use a Team plan to share with more people.`,
        severity: ErrorSeverity.Medium,
      });
    }

    if (isPaidShare && !args.confirmPayment) {
      return {
        success: false as const,
        requiresConfirmation: true as const,
        freeLimit: limits.includedSharesPerProject,
        message: `Adding a share costs $${ADD_ON_PRICES_USD.share}/month. Confirm to proceed.`,
      };
    }

    const now = Date.now();
    const shareId = await ctx.db.insert("projectShare", {
      projectId: project._id,
      userId: target._id,
      encryptedProjectKey: args.encryptedProjectKey,
      role: args.role,
      sharedBy: args.userId,
      sharedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(project._id, { shareUsageCount: activeCount + 1 });

    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: args.userId,
      action: "share.added",
      metadata: { sharedUserId: target._id, sharedUserEmail: target.email, role: args.role },
    });
    if (organizationId === undefined) await requestUsageSync(ctx, args.userId);
    await ctx.scheduler.runAfter(0, internal.emails._send, {
      userId: target._id,
      to: target.email,
      data: {
        kind: EmailKind.CollaboratorAdded,
        userName: target.name || "there",
        projectName: project.name,
        ownerName: owner.name || "someone",
        projectId: project._id,
        role: args.role,
      },
    });

    log.info("Project shared", { projectId: project._id, targetUser: target._id, isPaidShare });
    return { success: true as const, shareId };
  },
});

export const shareProject = protectedAction({
  args: {
    projectId: v.id("project"),
    userEmail: v.string(),
    encryptedProjectKey: v.string(),
    confirmPayment: v.optional(v.boolean()),
    role: v.optional(projectAccessRoleValidator),
  },
  handler: async (ctx, args): Promise<ShareProjectResult> => {
    await checkRateLimit(ctx, "write");

    const result: ShareGateResult = await ctx.runMutation(internal.projectShare._shareProject, {
      userId: ctx.userId,
      projectId: args.projectId,
      userEmail: args.userEmail,
      encryptedProjectKey: args.encryptedProjectKey,
      confirmPayment: args.confirmPayment ?? false,
      role: args.role,
    });

    if ("requiresProPlan" in result) {
      return { ...result, checkoutUrl: await createCheckoutUrlSafely(ctx) };
    }
    return result;
  },
});

export const _revokeShare = internalMutation({
  args: { userId: v.string(), shareId: v.id("projectShare") },
  handler: async (ctx, { userId, shareId }) => {
    const actor = { ...ctx, userId };
    const share = await loadShareOrThrow(ctx, shareId);
    const project = await getProjectOrThrow(ctx, share.projectId);
    await assertProjectAccess(actor, project);
    await assertProjectManager(actor, project, "revoke this share");
    assertNotRevoked(share);
    await assertNotGrantedByOrganization(ctx, project, share.userId);

    await revokeAndCount(ctx, share);

    const revokedUser = await findUser(ctx, share.userId);
    await insertActionLog(ctx, {
      projectId: share.projectId,
      projectName: project.name,
      userId,
      action: "share.revoked",
      metadata: {
        sharedUserId: share.userId,
        sharedUserEmail: revokedUser?.email,
        keyRotated: false,
      },
    });
    await notifyRemoved(ctx, project, revokedUser, userId);
    if (project.organizationId === undefined) await requestUsageSync(ctx, userId);

    log.info("Share revoked", { shareId, projectId: share.projectId, userId });
    return { success: true };
  },
});

export const revokeShare = protectedAction({
  args: { shareId: v.id("projectShare") },
  handler: async (ctx, { shareId }): Promise<{ success: boolean }> => {
    await checkRateLimit(ctx, "write");
    return await ctx.runMutation(internal.projectShare._revokeShare, {
      userId: ctx.userId,
      shareId,
    });
  },
});

export const rotationPayloadArgs = {
  newEncryptedProjectKey: v.string(),
  rewrappedShares: v.array(
    v.object({ shareId: v.id("projectShare"), newEncryptedProjectKey: v.string() }),
  ),
  reEncryptedSecrets: v.array(
    v.object({ secretId: v.id("secret"), newEncryptedValue: v.string() }),
  ),
  rewrappedServiceAccounts: v.optional(
    v.array(
      v.object({ serviceAccountId: v.id("serviceAccount"), newEncryptedProjectKey: v.string() }),
    ),
  ),
  reEncryptedHistory: v.optional(
    v.array(v.object({ historyId: v.id("secretHistory"), newEncryptedValue: v.string() })),
  ),
  /** Whose public key wraps newEncryptedProjectKey. Clients before 0.16 leave it out. */
  wrappedForOwnerId: v.optional(v.string()),
};

const rotationArgs = {
  shareId: v.id("projectShare"),
  ...rotationPayloadArgs,
};

type RotationPayload = {
  newEncryptedProjectKey: string;
  rewrappedShares: Array<{ shareId: Id<"projectShare">; newEncryptedProjectKey: string }>;
  reEncryptedSecrets: Array<{ secretId: Id<"secret">; newEncryptedValue: string }>;
  rewrappedServiceAccounts?: Array<{
    serviceAccountId: Id<"serviceAccount">;
    newEncryptedProjectKey: string;
  }>;
  reEncryptedHistory?: Array<{ historyId: Id<"secretHistory">; newEncryptedValue: string }>;
  wrappedForOwnerId?: string;
};

function assertCovers(expected: string[], provided: string[], what: string) {
  const providedSet = new Set(provided);
  const missing = expected.filter((id) => !providedSet.has(id));
  const extra = provided.filter((id) => !expected.includes(id));

  if (missing.length > 0 || extra.length > 0 || providedSet.size !== provided.length) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message:
        missing.length > 0
          ? `Cannot rotate: ${missing.length} ${what} were not re-encrypted. Update Relic and try again.`
          : `Cannot rotate: invalid ${what} in request`,
      severity: ErrorSeverity.High,
      metadata: { missing, extra },
    });
  }
}

/**
 * Applies a client-computed project key rotation. The caller supplies every remaining
 * share, live secret, active service account, and history entry so the server can
 * reject partial rotations before writing anything.
 */
export async function rotateProjectKeyWithPayload(
  ctx: MutationCtx,
  args: {
    project: Doc<"project">;
    actorUserId: string;
    remainingShares: Doc<"projectShare">[];
    payload: RotationPayload;
  },
) {
  const { project, actorUserId, remainingShares, payload } = args;
  // Older clients always wrap the new key for the person rotating it. From an admin, that would
  // replace the owner's copy with one the owner can't open.
  if ((payload.wrappedForOwnerId ?? actorUserId) !== project.ownerId) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message:
        payload.wrappedForOwnerId === undefined
          ? "Update Relic to rotate the key of a project someone else created."
          : "This project has a new owner. Reload and try again.",
      severity: ErrorSeverity.High,
    });
  }
  const serviceAccounts = await ctx.db
    .query("serviceAccount")
    .withIndex("by_project_revoked", (q) =>
      q.eq("projectId", project._id).eq("revokedAt", undefined),
    )
    .collect();
  const secrets = await ctx.db
    .query("secret")
    .withIndex("by_project_deleted", (q) => q.eq("projectId", project._id).eq("isDeleted", false))
    .collect();

  const rewrappedServiceAccounts = payload.rewrappedServiceAccounts ?? [];
  assertCovers(
    secrets.map((s) => s._id),
    payload.reEncryptedSecrets.map((s) => s.secretId),
    "secret(s)",
  );
  assertCovers(
    remainingShares.map((s) => s._id),
    payload.rewrappedShares.map((s) => s.shareId),
    "collaborator key(s)",
  );
  assertCovers(
    serviceAccounts.map((s) => s._id),
    rewrappedServiceAccounts.map((s) => s.serviceAccountId),
    "service account key(s)",
  );

  const now = Date.now();
  const oldKeyVersion = project.keyVersion;
  const newKeyVersion = oldKeyVersion + 1;
  const secretsById = new Map(secrets.map((s) => [s._id, s]));
  const keyRotationTimestamps = secrets.some((s) => s.valueChangedAt === undefined)
    ? await loadKeyRotationTimestamps(ctx, project._id)
    : [];

  await ctx.db.patch(project._id, {
    encryptedProjectKey: payload.newEncryptedProjectKey,
    keyVersion: newKeyVersion,
    updatedAt: now,
  });

  for (const { shareId, newEncryptedProjectKey } of payload.rewrappedShares) {
    await ctx.db.patch(shareId, { encryptedProjectKey: newEncryptedProjectKey, updatedAt: now });
  }
  for (const { serviceAccountId, newEncryptedProjectKey } of rewrappedServiceAccounts) {
    await ctx.db.patch(serviceAccountId, {
      encryptedProjectKey: newEncryptedProjectKey,
      updatedAt: now,
    });
  }
  for (const { secretId, newEncryptedValue } of payload.reEncryptedSecrets) {
    // Re-encryption keeps the plaintext, so pin the value age before updatedAt moves.
    const existing = secretsById.get(secretId);
    await ctx.db.patch(secretId, {
      encryptedValue: newEncryptedValue,
      encryptionKeyVersion: newKeyVersion,
      valueChangedAt:
        existing?.valueChangedAt ??
        (existing ? inferValueChangedAt(existing, keyRotationTimestamps) : undefined),
      updatedAt: now,
      updatedBy: actorUserId,
    });
  }

  const { historyReEncrypted, historyPurged } = await rotateProjectHistory(
    ctx,
    project._id,
    payload.reEncryptedHistory ?? [],
    newKeyVersion,
  );

  await invalidateProjectCache(ctx, project._id);

  // A completed rotation invalidates the old project key for every queued deprovisioning.
  const pendingRotations = await ctx.db
    .query("pendingKeyRotation")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .collect();
  for (const pending of pendingRotations) {
    await ctx.db.delete(pending._id);
  }

  return {
    now,
    oldKeyVersion,
    newKeyVersion,
    secretsReEncrypted: payload.reEncryptedSecrets.length,
    sharesUpdated: payload.rewrappedShares.length,
    serviceAccountsRewrapped: rewrappedServiceAccounts.length,
    historyReEncrypted,
    historyPurged,
  };
}

/** Changes what one person may do in an organization's project. Their key stays the same. */
export const setShareRole = protectedMutation({
  args: { shareId: v.id("projectShare"), role: projectAccessRoleValidator },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, { shareId, role }): Promise<{ success: boolean }> => {
    const share = await loadShareOrThrow(ctx, shareId);
    const project = await getProjectOrThrow(ctx, share.projectId);
    await assertProjectAccess(ctx, project);
    await assertProjectManager(ctx, project, "change roles");
    await checkRateLimit(ctx, "write");
    assertNotRevoked(share);
    if (project.organizationId === undefined) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Only an organization's project can have editors",
        severity: ErrorSeverity.Medium,
      });
    }

    await ctx.db.patch(share._id, { role, updatedAt: Date.now() });
    const user = await findUser(ctx, share.userId);
    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: ctx.userId,
      action: "share.role_updated",
      metadata: { shareId, sharedUserId: share.userId, sharedUserEmail: user?.email, role },
    });
    return { success: true };
  },
});

/** Revokes a share and rotates the project key in a single transaction, so no state is ever half-rotated. */
export const _revokeShareWithRotation = internalMutation({
  args: { userId: v.string(), ...rotationArgs },
  handler: async (ctx, args) => {
    const actor = { ...ctx, userId: args.userId };
    const share = await loadShareOrThrow(ctx, args.shareId);
    const project = await getProjectOrThrow(ctx, share.projectId);
    await assertProjectAccess(actor, project);
    await assertProjectManager(actor, project, "revoke this share");
    assertNotRevoked(share);
    await assertNotGrantedByOrganization(ctx, project, share.userId);

    const remainingShares = (await listActiveSharesByProject(ctx, project._id)).filter(
      (s) => s._id !== share._id,
    );

    await revokeAndCount(ctx, share);
    const rotation = await rotateProjectKeyWithPayload(ctx, {
      project,
      actorUserId: args.userId,
      remainingShares,
      payload: args,
    });

    await ctx.db.insert("keyRotation", {
      projectId: project._id,
      oldKeyVersion: rotation.oldKeyVersion,
      newKeyVersion: rotation.newKeyVersion,
      rotatedBy: args.userId,
      reason: "share_revoked",
      secretsReEncrypted: rotation.secretsReEncrypted,
      sharesUpdated: rotation.sharesUpdated,
      historyReEncrypted: rotation.historyReEncrypted,
      historyPurged: rotation.historyPurged,
      createdAt: rotation.now,
    });

    const revokedUser = await findUser(ctx, share.userId);
    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: args.userId,
      action: "share.revoked",
      metadata: {
        sharedUserId: share.userId,
        sharedUserEmail: revokedUser?.email,
        keyRotated: true,
        oldKeyVersion: rotation.oldKeyVersion,
        newKeyVersion: rotation.newKeyVersion,
        secretsReEncrypted: rotation.secretsReEncrypted,
        sharesUpdated: rotation.sharesUpdated,
        historyReEncrypted: rotation.historyReEncrypted,
        historyPurged: rotation.historyPurged,
      },
    });
    await notifyRemoved(ctx, project, revokedUser, args.userId);
    if (project.organizationId === undefined) await requestUsageSync(ctx, args.userId);

    log.info("Share revoked with key rotation", {
      shareId: share._id,
      projectId: project._id,
      secretsReEncrypted: rotation.secretsReEncrypted,
      sharesRewrapped: rotation.sharesUpdated,
      serviceAccountsRewrapped: rotation.serviceAccountsRewrapped,
      historyReEncrypted: rotation.historyReEncrypted,
      historyPurged: rotation.historyPurged,
    });
    return { success: true };
  },
});

export const revokeShareWithRotation = protectedAction({
  args: rotationArgs,
  handler: async (ctx, args): Promise<{ success: boolean }> => {
    await checkRateLimit(ctx, "write");
    return await ctx.runMutation(internal.projectShare._revokeShareWithRotation, {
      userId: ctx.userId,
      ...args,
    });
  },
});

/**
 * Completes a key rotation queued by SCIM deprovisioning. The revoked share is already
 * gone, so this applies the same client-computed payload as revoking a collaborator.
 */
export const _completePendingKeyRotation = internalMutation({
  args: {
    userId: v.string(),
    pendingRotationId: v.id("pendingKeyRotation"),
    ...rotationPayloadArgs,
  },
  handler: async (ctx, args) => {
    const pending = await ctx.db.get(args.pendingRotationId);
    if (!pending) {
      createError({
        code: ErrorCode.REQUEST_NOT_FOUND,
        message: "Key rotation request not found or already completed",
        severity: ErrorSeverity.High,
      });
    }
    const project = await getProjectOrThrow(ctx, pending.projectId);
    if (!canManageProject(await getProjectRole(ctx, project, args.userId))) {
      permissionError("rotate this project key");
    }

    const remainingShares = await listActiveSharesByProject(ctx, project._id);
    const rotation = await rotateProjectKeyWithPayload(ctx, {
      project,
      actorUserId: args.userId,
      remainingShares,
      payload: args,
    });

    await ctx.db.insert("keyRotation", {
      projectId: project._id,
      oldKeyVersion: rotation.oldKeyVersion,
      newKeyVersion: rotation.newKeyVersion,
      rotatedBy: args.userId,
      reason: pending.reason,
      secretsReEncrypted: rotation.secretsReEncrypted,
      sharesUpdated: rotation.sharesUpdated,
      historyReEncrypted: rotation.historyReEncrypted,
      historyPurged: rotation.historyPurged,
      createdAt: rotation.now,
    });

    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: args.userId,
      action: "project.key_rotated",
      metadata: {
        reason: pending.reason,
        oldKeyVersion: rotation.oldKeyVersion,
        newKeyVersion: rotation.newKeyVersion,
        secretsReEncrypted: rotation.secretsReEncrypted,
        sharesUpdated: rotation.sharesUpdated,
        historyReEncrypted: rotation.historyReEncrypted,
        historyPurged: rotation.historyPurged,
        sharedUserId: pending.revokedUserId,
        sharedUserEmail: pending.revokedUserEmail,
      },
    });
    if (project.organizationId === undefined) await requestUsageSync(ctx, args.userId);

    log.info("Completed pending key rotation", {
      pendingRotationId: pending._id,
      projectId: project._id,
      reason: pending.reason,
      secretsReEncrypted: rotation.secretsReEncrypted,
      sharesRewrapped: rotation.sharesUpdated,
    });
    return { success: true };
  },
});

export const completePendingKeyRotation = protectedAction({
  args: {
    pendingRotationId: v.id("pendingKeyRotation"),
    ...rotationPayloadArgs,
  },
  handler: async (ctx, args): Promise<{ success: boolean }> => {
    await checkRateLimit(ctx, "keyRotation");
    return await ctx.runMutation(internal.projectShare._completePendingKeyRotation, {
      userId: ctx.userId,
      ...args,
    });
  },
});

export const listActiveProjectSharesByProject = protectedQuery({
  args: { projectId: v.id("project") },
  handler: async (ctx, args) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    await assertProjectManager(ctx, project, "list shares for this project");

    const getUser = userCache(ctx);
    const shares = await listActiveSharesByProject(ctx, args.projectId);

    return {
      shares: await Promise.all(
        shares.map(async (share) => {
          const [user, sharedBy] = await Promise.all([
            getUser(share.userId),
            getUser(share.sharedBy),
          ]);
          return {
            id: share._id,
            projectId: share.projectId,
            userId: share.userId,
            userEmail: user?.email || "Unknown",
            userName: user?.name || "Unknown",
            userPublicKey: user?.publicKey || null,
            role: (await getProjectRole(ctx, project, share.userId)) ?? "viewer",
            sharedBy: share.sharedBy,
            sharedByEmail: sharedBy?.email || "Unknown",
            sharedAt: share.sharedAt,
            createdAt: share.createdAt,
          };
        }),
      ),
    };
  },
});

export const listActiveSharedProjectsForCurrentUser = protectedQuery({
  args: {},
  handler: async (ctx) => {
    const getUser = userCache(ctx);
    const shares = await listActiveSharesByUser(ctx, ctx.userId);
    const organizations = new Map<string, ReturnType<typeof findOrganization>>();
    const getOrganization = (id: string) => {
      let pending = organizations.get(id);
      if (!pending) {
        pending = findOrganization(ctx, id);
        organizations.set(id, pending);
      }
      return pending;
    };

    const results = await Promise.all(
      shares.map(async (share) => {
        const project = await ctx.db.get(share.projectId);
        if (!project) return null;

        const [owner, unlocked] = await Promise.all([
          getUser(project.ownerId),
          project.isArchived ? Promise.resolve(false) : isUnlockedByOwnerPlan(ctx, project),
        ]);

        const isRestricted = !unlocked;
        const role = await getProjectRole(ctx, project, ctx.userId);
        if (!role) return null;
        const organization =
          project.organizationId === undefined
            ? null
            : await getOrganization(project.organizationId);
        return {
          id: share._id,
          projectId: share.projectId,
          projectName: project.name,
          projectSlug: project.slug,
          ownerId: project.ownerId,
          ownerEmail: owner?.email || "Unknown",
          ownerName: owner?.name || "Unknown",
          organizationId: project.organizationId ?? null,
          organizationName: organization?.name ?? null,
          role,
          canEdit: canEditProject(role),
          canManage: canManageProject(role),
          sharedAt: share.sharedAt,
          encryptedProjectKey:
            isRestricted || project.isArchived ? null : share.encryptedProjectKey,
          isRestricted,
          isArchived: project.isArchived,
          status: project.isArchived
            ? ("archived" as const)
            : isRestricted
              ? ("restricted" as const)
              : ("shared" as const),
        };
      }),
    );

    return { shares: results.filter((r) => r !== null) };
  },
});

export const getProjectShareByProjectForCurrentUser = protectedQuery({
  args: { projectId: v.id("project") },
  handler: async (ctx, args) => {
    const share = await findActiveShare(ctx, args.projectId, ctx.userId);
    if (!share) notFoundError("share");

    const project = await getProjectOrThrow(ctx, args.projectId);
    const { accessible } = await isProjectAccessible(ctx, project);
    if (!accessible) {
      createError({
        code: ErrorCode.PROJECT_INACCESSIBLE,
        message: "This project is not accessible",
        severity: ErrorSeverity.High,
      });
    }

    return {
      id: share._id,
      projectId: share.projectId,
      encryptedProjectKey: share.encryptedProjectKey,
      sharedAt: share.sharedAt,
    };
  },
});

export const _loadShareById = internalQuery({
  args: { shareId: v.id("projectShare") },
  returns: doc(schema, "projectShare"),
  handler: async (ctx, { shareId }) => loadShareOrThrow(ctx, shareId),
});

export const _loadActiveSharesByProject = internalQuery({
  args: { projectId: v.id("project") },
  returns: v.array(doc(schema, "projectShare")),
  handler: async (ctx, { projectId }) => listActiveSharesByProject(ctx, projectId),
});

export const _loadActiveSharesByUser = internalQuery({
  args: { userId: v.string() },
  returns: v.array(doc(schema, "projectShare")),
  handler: async (ctx, { userId }) => listActiveSharesByUser(ctx, userId),
});

export const _loadActiveShareByProjectAndUser = internalQuery({
  args: { projectId: v.id("project"), userId: v.string() },
  returns: v.union(doc(schema, "projectShare"), v.null()),
  handler: async (ctx, { projectId, userId }) => findActiveShare(ctx, projectId, userId),
});
