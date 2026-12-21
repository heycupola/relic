import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { requestUsageSync } from "../billing";
import { insertActionLog, listActiveSharesByProject, listActiveSharesByUser } from "./data";
import { betterAuthAdapter } from "./betterAuthStore";
import { createLogger } from "./logger";

const log = createLogger("deprovisioning");

export type DeprovisionReason = "deprovisioned" | "deactivated";

export interface DeprovisionResult {
  revokedShares: number;
  pendingRotations: number;
  revokedApiKeys: number;
}

/**
 * Removes every collaborator share held by a user and queues a project key rotation
 * for each affected owner. The server cannot re-encrypt secret values because it
 * never holds the plaintext or project key, so the owner's device completes the
 * rotation later. The revoked share is blocked immediately.
 */
export async function revokeUserProjectAccess(
  ctx: MutationCtx,
  args: {
    userId: string;
    email?: string;
    reason: DeprovisionReason;
    requestedBy: string;
  },
): Promise<DeprovisionResult> {
  const now = Date.now();
  const shares = await listActiveSharesByUser(ctx, args.userId);
  const sharesByProject = new Map<Id<"project">, Doc<"projectShare">[]>();
  for (const share of shares) {
    const existing = sharesByProject.get(share.projectId) ?? [];
    existing.push(share);
    sharesByProject.set(share.projectId, existing);
  }

  let revokedShares = 0;
  let pendingRotations = 0;

  for (const [projectId, projectShares] of sharesByProject) {
    const project = await ctx.db.get(projectId);
    if (!project) {
      for (const share of projectShares) {
        await ctx.db.patch(share._id, { revokedAt: now, updatedAt: now });
        revokedShares++;
      }
      continue;
    }

    for (const share of projectShares) {
      await ctx.db.patch(share._id, { revokedAt: now, updatedAt: now });
      revokedShares++;
      await insertActionLog(ctx, {
        projectId: project._id,
        projectName: project.name,
        userId: args.requestedBy,
        action: "share.revoked",
        metadata: {
          sharedUserId: args.userId,
          sharedUserEmail: args.email,
          shareId: share._id,
          reason: args.reason,
          keyRotated: false,
        },
      });
    }

    const remaining = (await listActiveSharesByProject(ctx, projectId)).length;
    await ctx.db.patch(projectId, { shareUsageCount: remaining });
    await requestUsageSync(ctx, project.ownerId);

    const alreadyQueued = await ctx.db
      .query("pendingKeyRotation")
      .withIndex("by_project_revoked_user", (q) =>
        q.eq("projectId", projectId).eq("revokedUserId", args.userId),
      )
      .first();
    if (!alreadyQueued) {
      await ctx.db.insert("pendingKeyRotation", {
        projectId,
        ownerId: project.ownerId,
        revokedUserId: args.userId,
        revokedUserEmail: args.email,
        shareId: projectShares[0]?._id,
        reason: args.reason,
        requestedBy: args.requestedBy,
        requestedAt: now,
      });
      pendingRotations++;
    }
  }

  const apiKeys = await ctx.db
    .query("apiKey")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  let revokedApiKeys = 0;
  for (const key of apiKeys) {
    if (key.revokedAt !== undefined) continue;
    await ctx.db.patch(key._id, { revokedAt: now });
    revokedApiKeys++;
  }

  // Sign the deprovisioned user out everywhere. Loop in case the user has many sessions.
  for (let page = 0; page < 10; page++) {
    const result = await ctx.runMutation(betterAuthAdapter.deleteMany, {
      input: { model: "session", where: [{ field: "userId", value: args.userId }] },
      paginationOpts: { numItems: 100, cursor: null },
    });
    if (result.isDone) break;
  }

  log.info("Deprovisioned user project access", {
    userId: args.userId,
    reason: args.reason,
    revokedShares,
    pendingRotations,
    revokedApiKeys,
  });

  return { revokedShares, pendingRotations, revokedApiKeys };
}
