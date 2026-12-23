import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import {
  assertOrganizationCanWrite,
  assertProjectAccess,
  assertProjectManager,
  canManageProject,
  getProjectRole,
} from "./lib/access";
import {
  findActiveShare,
  findUser,
  getProjectOrThrow,
  insertActionLog,
  listActiveHeldProjects,
  listActiveOrganizationProjects,
  listActiveSharesByProject,
  listActiveSharesByUser,
} from "./lib/data";
import { createError, ErrorCode } from "./lib/errors";
import { createLogger } from "./lib/logger";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import {
  findOrganization,
  findOrganizationMember,
  findOrganizationPlan,
  getOrganizationPlanState,
  isOrganizationAdmin,
  listOrganizationMembers,
  type OrganizationMember,
} from "./lib/organizations";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity, type ProtectedQueryCtx } from "./lib/types";

const log = createLogger("organizationProject");

const MAX_GRANTS_PER_CALL = 100;

/** Members who get a project without being added to it by hand. */
function isEntitled(project: Doc<"project">, member: OrganizationMember): boolean {
  return isOrganizationAdmin(member.role) || (project.organizationAccess ?? "none") !== "none";
}

/** The organization's projects that this person may open, and whether it can take new ones. */
export const listOrganizationProjects = protectedQuery({
  args: { organizationId: v.string() },
  handler: async (ctx, { organizationId }) => {
    const member = await findOrganizationMember(ctx, organizationId, ctx.userId);
    if (!member) return { canAddProjects: false, isReadOnly: false, projects: [] };

    const plan = await getOrganizationPlanState(ctx, organizationId);
    const projects = await listActiveOrganizationProjects(ctx, organizationId);
    const isAdmin = isOrganizationAdmin(member.role);
    const rows = await Promise.all(
      projects.map(async (project) => {
        const role = await getProjectRole(ctx, project, ctx.userId);
        // Admins see every project, including one they are still waiting to receive a key for.
        if (!role && !isAdmin && !isEntitled(project, member)) return null;
        const shares = await listActiveSharesByProject(ctx, project._id);
        return {
          id: project._id,
          name: project.name,
          organizationAccess: project.organizationAccess ?? ("none" as const),
          memberCount: shares.length + 1,
          role,
          canManage: canManageProject(role),
          createdAt: project.createdAt,
        };
      }),
    );
    return {
      canAddProjects: !plan.isRestricted,
      isReadOnly: plan.isRestricted,
      projects: rows
        .filter((row) => row !== null)
        .sort((a, b) => a.name.localeCompare(b.name) || a.createdAt - b.createdAt),
    };
  },
});

async function listManagedProjects(ctx: ProtectedQueryCtx): Promise<Doc<"project">[]> {
  const held = await listActiveHeldProjects(ctx, ctx.userId);
  const projects = held.filter((project) => project.organizationId !== undefined);
  for (const share of await listActiveSharesByUser(ctx, ctx.userId)) {
    const project = await ctx.db.get(share.projectId);
    if (!project || project.isArchived || project.organizationId === undefined) continue;
    if (canManageProject(await getProjectRole(ctx, project, ctx.userId))) projects.push(project);
  }
  return projects;
}

async function wrappedKeyFor(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  userId: string,
): Promise<string | null> {
  if (project.ownerId === userId) return project.encryptedProjectKey;
  return (await findActiveShare(ctx, project._id, userId))?.encryptedProjectKey ?? null;
}

/**
 * Members who should have a project but don't hold its key yet. The server never has the key, so
 * someone who does must wrap it for them on their own device and send it to grantProjectKeys.
 */
export const listPendingKeyGrants = protectedQuery({
  args: { organizationId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const members = new Map<string, Promise<OrganizationMember[]>>();
    const users = new Map<string, ReturnType<typeof findUser>>();
    const once = <T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, load());
      return cache.get(key)!;
    };

    const projects = [];
    for (const project of await listManagedProjects(ctx)) {
      const { organizationId } = project;
      if (organizationId === undefined) continue;
      if (args.organizationId !== undefined && args.organizationId !== organizationId) continue;
      if ((await getOrganizationPlanState(ctx, organizationId)).isRestricted) continue;
      const encryptedProjectKey = await wrappedKeyFor(ctx, project, ctx.userId);
      if (!encryptedProjectKey) continue;

      const holders = new Set([
        project.ownerId,
        ...(await listActiveSharesByProject(ctx, project._id)).map((share) => share.userId),
      ]);
      const waiting = (
        await once(members, organizationId, () => listOrganizationMembers(ctx, organizationId))
      ).filter((member) => isEntitled(project, member) && !holders.has(member.userId));

      const rows = [];
      for (const member of waiting) {
        const user = await once(users, member.userId, () => findUser(ctx, member.userId));
        if (!user || user.banned) continue;
        rows.push({
          userId: member.userId,
          email: user.email,
          name: user.name,
          // Null until they set a master password, which creates their keys.
          publicKey: user.publicKey ?? null,
        });
      }
      if (rows.length === 0) continue;
      projects.push({
        projectId: project._id,
        projectName: project.name,
        organizationId,
        keyVersion: project.keyVersion,
        encryptedProjectKey,
        members: rows.sort((a, b) => a.email.localeCompare(b.email)),
      });
    }
    return { projects: projects.sort((a, b) => a.projectName.localeCompare(b.projectName)) };
  },
});

export const grantProjectKeys = protectedMutation({
  args: {
    projectId: v.id("project"),
    keyVersion: v.number(),
    grants: v.array(
      v.object({ userId: v.string(), publicKey: v.string(), encryptedProjectKey: v.string() }),
    ),
  },
  returns: v.object({ granted: v.number() }),
  handler: async (ctx, args): Promise<{ granted: number }> => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    await assertProjectManager(ctx, project, "give members access");
    await checkRateLimit(ctx, "write");

    const { organizationId } = project;
    if (organizationId === undefined || args.grants.length > MAX_GRANTS_PER_CALL) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message:
          organizationId === undefined
            ? "This project doesn't belong to an organization"
            : `Give access to at most ${MAX_GRANTS_PER_CALL} members at a time`,
        severity: ErrorSeverity.Low,
      });
    }
    await assertOrganizationCanWrite(ctx, organizationId);
    if (project.keyVersion !== args.keyVersion) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "The project key was rotated. Reload and try again.",
        severity: ErrorSeverity.Medium,
      });
    }

    const now = Date.now();
    let granted = 0;
    for (const grant of args.grants) {
      if (grant.userId === project.ownerId) continue;
      if (await findActiveShare(ctx, project._id, grant.userId)) continue;
      const member = await findOrganizationMember(ctx, organizationId, grant.userId);
      const user = member ? await findUser(ctx, grant.userId) : null;
      if (!member || !user || !isEntitled(project, member)) {
        createError({
          code: ErrorCode.INVALID_OPERATION,
          message: "Someone in this list no longer gets this project. Reload and try again.",
          severity: ErrorSeverity.Medium,
        });
      }
      // A key wrapped for a replaced public key could never be opened.
      if (user.publicKey !== grant.publicKey || !grant.encryptedProjectKey.trim()) {
        createError({
          code: ErrorCode.INVALID_RESOURCE_STATE,
          message: `The encryption key of ${user.email} changed. Reload and try again.`,
          severity: ErrorSeverity.Medium,
        });
      }

      const shareId = await ctx.db.insert("projectShare", {
        projectId: project._id,
        userId: grant.userId,
        encryptedProjectKey: grant.encryptedProjectKey,
        sharedBy: ctx.userId,
        sharedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await insertActionLog(ctx, {
        projectId: project._id,
        projectName: project.name,
        userId: ctx.userId,
        action: "share.added",
        metadata: {
          shareId,
          sharedUserId: grant.userId,
          sharedUserEmail: user.email,
          organizationId,
        },
      });
      granted++;
    }

    const active = await listActiveSharesByProject(ctx, project._id);
    await ctx.db.patch(project._id, { shareUsageCount: active.length });
    log.info("Organization members received a project key", { projectId: project._id, granted });
    return { granted };
  },
});

/** Turns an organization's right to own projects on or off. Called by billing, or by hand. */
export const _setOrganizationPlan = internalMutation({
  args: {
    organizationId: v.string(),
    plan: v.union(v.literal("team"), v.literal("enterprise"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, plan }) => {
    if (!(await findOrganization(ctx, organizationId))) {
      throw new Error("Organization not found");
    }
    const now = Date.now();
    const existing = await findOrganizationPlan(ctx, organizationId);
    if (plan === null) {
      if (existing && existing.endedAt === undefined) {
        await ctx.db.patch(existing._id, { endedAt: now, updatedAt: now });
      }
    } else if (existing) {
      await ctx.db.patch(existing._id, { plan, endedAt: undefined, updatedAt: now });
    } else {
      await ctx.db.insert("organizationPlan", {
        organizationId,
        plan,
        createdAt: now,
        updatedAt: now,
      });
    }
    log.info("Organization plan set", { organizationId, plan });
    return null;
  },
});
