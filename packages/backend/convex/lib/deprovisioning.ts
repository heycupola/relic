import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requestUsageSync } from "../billing";
import {
  findUser,
  insertActionLog,
  listActiveSharesByProject,
  listActiveSharesByUser,
} from "./data";
import { betterAuthAdapter } from "./betterAuthStore";
import {
  findOrganizationMember,
  isOrganizationAdmin,
  listOrganizationMembers,
} from "./organizations";
import { createLogger } from "./logger";
import { queueEmail } from "./notify";
import { EmailKind } from "./types";

const log = createLogger("deprovisioning");

export type DeprovisionReason = "deprovisioned" | "deactivated";

export interface DeprovisionResult {
  revokedShares: number;
  pendingRotations: number;
  revokedApiKeys: number;
}

type RevokedUser = {
  userId: string;
  email?: string;
  reason: DeprovisionReason;
  requestedBy: string;
};

/** Returns false when a rotation for this user is already waiting. */
async function queueRotation(
  ctx: MutationCtx,
  project: Pick<Doc<"project">, "_id" | "ownerId">,
  user: RevokedUser,
  shareId?: Id<"projectShare">,
): Promise<boolean> {
  const alreadyQueued = await ctx.db
    .query("pendingKeyRotation")
    .withIndex("by_project_revoked_user", (q) =>
      q.eq("projectId", project._id).eq("revokedUserId", user.userId),
    )
    .first();
  if (alreadyQueued) return false;
  await ctx.db.insert("pendingKeyRotation", {
    projectId: project._id,
    ownerId: project.ownerId,
    revokedUserId: user.userId,
    revokedUserEmail: user.email,
    shareId,
    reason: user.reason,
    requestedBy: user.requestedBy,
    requestedAt: Date.now(),
  });
  return true;
}

/**
 * Who takes over an organization's project when its owner leaves. Only someone who already holds
 * the key can: owners and admins of the organization first, then editors, then whoever has had
 * access the longest.
 */
export async function findSuccessorShare(
  ctx: Pick<QueryCtx, "db" | "runQuery">,
  project: Doc<"project">,
): Promise<Doc<"projectShare"> | null> {
  const { organizationId } = project;
  if (organizationId === undefined) return null;
  const candidates: Array<{ share: Doc<"projectShare">; rank: number }> = [];
  for (const share of await listActiveSharesByProject(ctx, project._id)) {
    if (share.userId === project.ownerId) continue;
    const member = await findOrganizationMember(ctx, organizationId, share.userId);
    const user = member ? await findUser(ctx, share.userId) : null;
    if (!member || !user || user.banned) continue;
    const isEditor = share.role === "editor" || project.organizationAccess === "editor";
    candidates.push({ share, rank: isOrganizationAdmin(member.role) ? 0 : isEditor ? 1 : 2 });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.share.sharedAt - b.share.sharedAt);
  return candidates[0]?.share ?? null;
}

/** Makes the successor the owner. Their wrapped copy of the key becomes the project's own copy. */
export async function transferProject(
  ctx: MutationCtx,
  project: Doc<"project">,
  successor: Doc<"projectShare">,
  user: RevokedUser,
): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(successor._id, { revokedAt: now, updatedAt: now });
  await ctx.db.patch(project._id, {
    ownerId: successor.userId,
    encryptedProjectKey: successor.encryptedProjectKey,
    shareUsageCount: (await listActiveSharesByProject(ctx, project._id)).length,
    updatedAt: now,
  });
  // Published by the previous owner under their name. The new owner can share again.
  const publications = await ctx.db
    .query("environmentShare")
    .withIndex("by_project", (q) => q.eq("projectId", project._id))
    .take(20);
  for (const publication of publications) await ctx.db.delete(publication._id);

  const newOwner = await findUser(ctx, successor.userId);
  await insertActionLog(ctx, {
    projectId: project._id,
    projectName: project.name,
    userId: user.requestedBy,
    action: "project.transferred",
    metadata: {
      sharedUserId: successor.userId,
      sharedUserEmail: newOwner?.email,
      organizationId: project.organizationId,
      reason: user.reason,
    },
  });
}

type QueuedRotation = { ownerId: string; projectName: string; isNewOwner: boolean };

/** One email per owner, however many of their projects the person could open. */
async function notifyOwners(ctx: MutationCtx, rotations: QueuedRotation[], removedEmail?: string) {
  for (const ownerId of new Set(rotations.map((rotation) => rotation.ownerId))) {
    await queueEmail(ctx, await findUser(ctx, ownerId), {
      kind: EmailKind.KeyRotationNeeded,
      removedEmail,
      projects: rotations
        .filter((rotation) => rotation.ownerId === ownerId)
        .map(({ projectName, isNewOwner }) => ({ name: projectName, isNewOwner })),
    });
  }
}

/** Hands over the organization projects a leaving user holds. Returns the rotations queued. */
async function transferHeldProjects(
  ctx: MutationCtx,
  user: RevokedUser & { organizationId?: string },
): Promise<QueuedRotation[]> {
  const held = await ctx.db
    .query("project")
    .withIndex("by_owner", (q) => q.eq("ownerId", user.userId))
    .collect();
  const queued: QueuedRotation[] = [];
  for (const project of held) {
    if (project.organizationId === undefined) continue;
    if (user.organizationId !== undefined && project.organizationId !== user.organizationId) {
      continue;
    }
    const successor = await findSuccessorShare(ctx, project);
    if (!successor) {
      log.warn("No other member holds the key of this organization project", {
        projectId: project._id,
        organizationId: project.organizationId,
      });
      continue;
    }
    await transferProject(ctx, project, successor, user);
    if (await queueRotation(ctx, { _id: project._id, ownerId: successor.userId }, user)) {
      queued.push({ ownerId: successor.userId, projectName: project.name, isNewOwner: true });
    }
  }
  return queued;
}

/**
 * Removes the collaborator shares a user holds and queues a project key rotation for each
 * affected owner. With an organization, only shares that came from it are removed: its own
 * projects, and personal projects of other members. Everything else the user has is untouched. The server
 * cannot re-encrypt secret values because it never holds the plaintext or project key, so the
 * owner's device completes the rotation later. The revoked share is blocked immediately.
 */
export async function revokeUserProjectAccess(
  ctx: MutationCtx,
  args: {
    userId: string;
    email?: string;
    reason: DeprovisionReason;
    requestedBy: string;
    organizationId?: string;
  },
): Promise<DeprovisionResult> {
  const now = Date.now();
  const { organizationId } = args;
  const rotations = await transferHeldProjects(ctx, args);

  const memberIds =
    organizationId === undefined
      ? null
      : new Set((await listOrganizationMembers(ctx, organizationId)).map((m) => m.userId));
  const isAffected = (project: Doc<"project"> | null) =>
    memberIds === null ||
    (project?.organizationId === undefined
      ? project !== null && memberIds.has(project.ownerId)
      : project.organizationId === organizationId);

  const shares = await listActiveSharesByUser(ctx, args.userId);
  const sharesByProject = new Map<Id<"project">, Doc<"projectShare">[]>();
  for (const share of shares) {
    const existing = sharesByProject.get(share.projectId) ?? [];
    existing.push(share);
    sharesByProject.set(share.projectId, existing);
  }

  const affectedProjects = new Set<Id<"project">>();
  let revokedShares = 0;

  for (const [projectId, projectShares] of sharesByProject) {
    const project = await ctx.db.get(projectId);
    if (!isAffected(project)) continue;
    affectedProjects.add(projectId);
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
    if (project.organizationId === undefined) await requestUsageSync(ctx, project.ownerId);
    if (await queueRotation(ctx, project, args, projectShares[0]?._id)) {
      rotations.push({
        ownerId: project.ownerId,
        projectName: project.name,
        isNewOwner: false,
      });
    }
  }
  await notifyOwners(ctx, rotations, args.email);
  const pendingRotations = rotations.length;

  const apiKeys = await ctx.db
    .query("apiKey")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  let revokedApiKeys = 0;
  for (const key of apiKeys) {
    if (key.revokedAt !== undefined) continue;
    if (organizationId !== undefined) {
      if (key.projectId === undefined) continue;
      const project = await ctx.db.get(key.projectId);
      if (!affectedProjects.has(key.projectId) && project?.organizationId !== organizationId) {
        continue;
      }
    }
    await ctx.db.patch(key._id, { revokedAt: now });
    revokedApiKeys++;
  }

  // Sign a deactivated user out everywhere. Loop in case the user has many sessions. Someone who
  // only left an organization keeps their own account and stays signed in.
  for (let page = 0; organizationId === undefined && page < 10; page++) {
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
