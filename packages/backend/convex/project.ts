import { type Infer, v } from "convex/values";
import { doc } from "convex-helpers/validators";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { createProCheckoutUrl, requestUsageSync, toBillingCustomer } from "./billing";
import {
  assertOrganizationCanWrite,
  assertPlanAllowsWrites,
  assertProjectAccess,
  assertProjectManager,
  assertProjectOwner,
  assertProjectPlanAllowsWrites,
  canEditProject,
  canManageProject,
  getProjectRole,
} from "./lib/access";
import {
  findActiveShare,
  findUser,
  getProjectOrThrow,
  insertActionLog,
  listActiveOrganizationProjects,
  listActiveOwnedProjects,
  listActiveSharesByProject,
  loadUser,
} from "./lib/data";
import {
  alreadyExistsError,
  CHOOSE_PLAN_URL,
  createError,
  ErrorCode,
  limitReachedError,
  permissionError,
} from "./lib/errors";
import { generateSlug } from "./lib/helpers";
import { createLogger } from "./lib/logger";
import { protectedAction, protectedMutation, protectedQuery } from "./lib/middleware";
import { type OrganizationAccess, organizationAccessValidator } from "./lib/organizationSchema";
import { findOrganization, findOrganizationMember } from "./lib/organizations";
import {
  ADD_ON_PRICES_USD,
  getAccessibleProjectIds,
  getPlanState,
  PLAN_PRICES_USD,
  PRO_YEARLY_PRICE_USD,
} from "./lib/plans";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity, type ProtectedActionCtx } from "./lib/types";
import { getRecording } from "./lib/usage";
import schema from "./schema";

const log = createLogger("project");

const projectLimitsValidator = v.object({
  hasPro: v.boolean(),
  freeLimit: v.number(),
  totalProjectsCount: v.number(),
  purchasedProjectsCount: v.number(),
  unusedProjects: v.number(),
  includedUsage: v.number(),
});

export const _getProjectLimits = internalQuery({
  args: { userId: v.string() },
  returns: projectLimitsValidator,
  handler: async (ctx, { userId }) => {
    const user = await loadUser(ctx, userId);
    const { isPro, limits } = getPlanState(user);
    const count = (await listActiveOwnedProjects(ctx, userId)).length;
    const included = limits.includedProjects;

    return {
      hasPro: isPro,
      freeLimit: included,
      totalProjectsCount: count,
      purchasedProjectsCount: isPro ? Math.max(0, count - included) : 0,
      unusedProjects: Math.max(0, included - count),
      includedUsage: Math.max(included, count),
    };
  },
});

export const getLimits = protectedAction({
  args: {},
  returns: v.object({ usage: v.number(), includedUsage: v.number() }),
  handler: async (ctx): Promise<{ usage: number; includedUsage: number }> => {
    const limits = await ctx.runQuery(internal.project._getProjectLimits, { userId: ctx.userId });
    return { usage: limits.totalProjectsCount, includedUsage: limits.freeLimit };
  },
});

export const getProjectLimits = protectedAction({
  args: {},
  returns: projectLimitsValidator,
  handler: async (ctx): Promise<Infer<typeof projectLimitsValidator>> => {
    return await ctx.runQuery(internal.project._getProjectLimits, { userId: ctx.userId });
  },
});

const createProjectResult = v.union(
  v.object({
    status: v.literal("success"),
    projectId: v.id("project"),
    message: v.optional(v.string()),
  }),
  v.object({
    status: v.literal("requiresProPlan"),
    checkoutUrl: v.union(v.string(), v.null()),
    message: v.optional(v.string()),
  }),
  v.object({
    status: v.literal("requiresConfirmation"),
    balance: v.number(),
    freeLimit: v.number(),
    message: v.optional(v.string()),
  }),
);

/** Names are unique among one person's own projects, and among one organization's projects. */
async function assertUniqueSlug(
  ctx: Pick<MutationCtx, "db">,
  scope: { ownerId: string; organizationId?: string },
  slug: string,
  exceptId?: Id<"project">,
) {
  const { ownerId, organizationId } = scope;
  const active =
    organizationId === undefined
      ? await ctx.db
          .query("project")
          .withIndex("by_owner_slug", (q) => q.eq("ownerId", ownerId).eq("slug", slug))
          .filter((q) => q.eq(q.field("isArchived"), false))
          .collect()
      : await listActiveOrganizationProjects(ctx, organizationId);
  const clash = active.some(
    (project) =>
      project._id !== exceptId &&
      project.slug === slug &&
      project.organizationId === organizationId,
  );
  if (clash) alreadyExistsError("project", ErrorSeverity.Medium);
}

/** Any member may put projects in the organization while its plan covers them. */
async function assertCanAddProjects(
  ctx: Pick<MutationCtx, "db" | "runQuery">,
  organizationId: string,
  userId: string,
) {
  if (!(await findOrganizationMember(ctx, organizationId, userId))) {
    permissionError("add projects to this organization");
  }
  await assertOrganizationCanWrite(ctx, organizationId);
}

function validateProjectName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "Project name is required",
      severity: ErrorSeverity.Low,
    });
  }
  return trimmed;
}

type CreateProjectGateResult =
  | { status: "success"; projectId: Id<"project"> }
  | { status: "requiresProPlan"; message: string }
  | { status: "requiresConfirmation"; balance: number; freeLimit: number; message: string };

export const _createProject = internalMutation({
  args: {
    ownerId: v.string(),
    name: v.string(),
    encryptedProjectKey: v.string(),
    confirmPayment: v.boolean(),
    organizationId: v.optional(v.string()),
    organizationAccess: v.optional(organizationAccessValidator),
  },
  handler: async (ctx, args): Promise<CreateProjectGateResult> => {
    const { organizationId } = args;
    const name = validateProjectName(args.name);
    const user = await loadUser(ctx, args.ownerId);
    const { plan, isPro, limits } = getPlanState(user);
    const count = (await listActiveOwnedProjects(ctx, args.ownerId)).length;
    const isPaidProject = organizationId === undefined && count >= limits.includedProjects;

    if (organizationId !== undefined) {
      await assertCanAddProjects(ctx, organizationId, args.ownerId);
    }

    if (isPaidProject && !isPro) {
      return {
        status: "requiresProPlan" as const,
        message:
          plan === "none"
            ? `Relic Pro is required to create projects. It costs $${PLAN_PRICES_USD.pro}/month or $${PRO_YEARLY_PRICE_USD}/year.`
            : `Project limit reached (${count}/${limits.includedProjects}). Upgrade to Pro for more projects.`,
      };
    }

    if (isPaidProject && !args.confirmPayment) {
      return {
        status: "requiresConfirmation" as const,
        balance: 0,
        freeLimit: limits.includedProjects,
        message: `Adding a project costs $${ADD_ON_PRICES_USD.project}/month.`,
      };
    }

    const slug = generateSlug(name);
    await assertUniqueSlug(ctx, { ownerId: args.ownerId, organizationId }, slug);

    const now = Date.now();
    const projectId = await ctx.db.insert("project", {
      name,
      slug,
      ownerId: args.ownerId,
      organizationId,
      organizationAccess:
        organizationId === undefined ? undefined : (args.organizationAccess ?? "none"),
      encryptedProjectKey: args.encryptedProjectKey,
      keyVersion: 1,
      shareUsageCount: 0,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    });

    await insertActionLog(ctx, {
      projectId,
      projectName: name,
      userId: args.ownerId,
      action: "project.created",
      metadata: organizationId === undefined ? undefined : { organizationId },
    });
    if (organizationId === undefined) await requestUsageSync(ctx, args.ownerId);

    log.info("Project created", { projectId, userId: args.ownerId, isPaidProject });
    return { status: "success" as const, projectId };
  },
});

export const createProject = protectedAction({
  args: {
    name: v.string(),
    encryptedProjectKey: v.string(),
    confirmPayment: v.optional(v.boolean()),
    organizationId: v.optional(v.string()),
    organizationAccess: v.optional(organizationAccessValidator),
  },
  returns: createProjectResult,
  handler: async (ctx, args): Promise<Infer<typeof createProjectResult>> => {
    await checkRateLimit(ctx, "write");

    const result: CreateProjectGateResult = await ctx.runMutation(internal.project._createProject, {
      ownerId: ctx.userId,
      name: args.name,
      encryptedProjectKey: args.encryptedProjectKey,
      confirmPayment: args.confirmPayment ?? false,
      organizationId: args.organizationId,
      organizationAccess: args.organizationAccess,
    });

    if (result.status !== "requiresProPlan") return result;

    return { ...result, checkoutUrl: await createCheckoutUrlSafely(ctx) };
  },
});

export async function createCheckoutUrlSafely(ctx: ProtectedActionCtx): Promise<string | null> {
  try {
    return await createProCheckoutUrl(
      ctx,
      toBillingCustomer({ _id: ctx.userId, name: ctx.name ?? "", email: ctx.email ?? "" }),
    );
  } catch (error) {
    log.error("Failed to create checkout URL", { error: String(error) });
    return null;
  }
}

export const listUserProjects = protectedQuery({
  args: {},
  handler: async (ctx) => {
    const user = await loadUser(ctx, ctx.userId);
    const state = getPlanState(user);

    const projects = await ctx.db
      .query("project")
      .withIndex("by_owner", (q) => q.eq("ownerId", ctx.userId))
      .collect();

    const accessible = getAccessibleProjectIds(
      projects.filter((p) => !p.isArchived && p.organizationId === undefined),
      state,
    );
    const organizationNames = await loadOrganizationNames(ctx, projects);

    return {
      projects: projects.map((p) => {
        const isRestricted =
          !p.isArchived && p.organizationId === undefined && !accessible.has(p._id);
        return {
          id: p._id,
          name: p.name,
          slug: p.slug,
          description: p.description,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          isRestricted,
          isArchived: p.isArchived,
          status: p.isArchived
            ? ("archived" as const)
            : isRestricted
              ? ("restricted" as const)
              : ("owned" as const),
          ownerId: p.ownerId,
          shareUsageCount: p.shareUsageCount,
          organizationId: p.organizationId ?? null,
          organizationName: organizationNames.get(p.organizationId ?? "") ?? null,
        };
      }),
      isInGracePeriod: state.inGracePeriod,
      gracePeriodDaysRemaining: state.inGracePeriod ? state.gracePeriodDaysRemaining : undefined,
    };
  },
});

export const getProject = protectedQuery({
  args: { projectId: v.id("project") },
  handler: async (ctx, args) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);

    // Each member gets the project key wrapped for their own RSA key; the owner's copy is useless to others.
    let encryptedProjectKey = project.encryptedProjectKey;
    if (project.ownerId !== ctx.userId) {
      const share = await findActiveShare(ctx, project._id, ctx.userId);
      if (share) encryptedProjectKey = share.encryptedProjectKey;
    }

    const role = await getProjectRole(ctx, project, ctx.userId);
    const canManage = canManageProject(role);
    // A rotation wraps the new key for the owner too, and an admin's device needs their key for it.
    const owner = canManage ? await findUser(ctx, project.ownerId) : null;
    const organization =
      project.organizationId === undefined
        ? null
        : await findOrganization(ctx, project.organizationId);

    return {
      id: project._id,
      name: project.name,
      slug: project.slug,
      description: project.description,
      ownerId: project.ownerId,
      ownerPublicKey: owner?.publicKey ?? null,
      organizationId: project.organizationId ?? null,
      organizationName: organization?.name ?? null,
      organizationAccess: project.organizationAccess ?? null,
      role,
      canEdit: canEditProject(role),
      canManage,
      isArchived: project.isArchived,
      keyVersion: project.keyVersion,
      encryptedProjectKey,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };
  },
});

async function loadOrganizationNames(
  ctx: Pick<QueryCtx, "runQuery">,
  projects: Doc<"project">[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const { organizationId } of projects) {
    if (organizationId === undefined || names.has(organizationId)) continue;
    const organization = await findOrganization(ctx, organizationId);
    if (organization) names.set(organizationId, organization.name);
  }
  return names;
}

/** Moves a personal project into an organization. Its key, and everyone's copy of it, stay the same. */
export const moveProjectToOrganization = protectedMutation({
  args: {
    projectId: v.id("project"),
    organizationId: v.string(),
    organizationAccess: v.optional(organizationAccessValidator),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args): Promise<{ success: boolean }> => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    assertProjectOwner(ctx, project, "move this project");
    await assertProjectAccess(ctx, project);
    await checkRateLimit(ctx, "write");

    if (project.organizationId !== undefined) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "This project already belongs to an organization",
        severity: ErrorSeverity.Low,
      });
    }
    await assertCanAddProjects(ctx, args.organizationId, ctx.userId);

    const outsiders: string[] = [];
    for (const share of await listActiveSharesByProject(ctx, project._id)) {
      if (await findOrganizationMember(ctx, args.organizationId, share.userId)) continue;
      outsiders.push((await findUser(ctx, share.userId))?.email ?? "a deleted account");
    }
    if (outsiders.length > 0) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: `Not in the organization: ${outsiders.join(", ")}. Invite them, or remove them from the project first.`,
        severity: ErrorSeverity.Medium,
      });
    }

    await assertUniqueSlug(
      ctx,
      { ownerId: project.ownerId, organizationId: args.organizationId },
      project.slug,
    );
    const organizationAccess: OrganizationAccess = args.organizationAccess ?? "none";
    const recording = await getRecording(ctx, project);
    await ctx.db.patch(project._id, {
      // The organization's setting says nothing about the time before the move.
      usageSince: recording.enabled ? recording.since : Date.now(),
      organizationId: args.organizationId,
      organizationAccess,
      updatedAt: Date.now(),
    });
    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: ctx.userId,
      action: "project.moved_to_organization",
      metadata: { organizationId: args.organizationId, organizationAccess },
    });
    await requestUsageSync(ctx, ctx.userId);

    log.info("Project moved to organization", {
      projectId: project._id,
      organizationId: args.organizationId,
    });
    return { success: true };
  },
});

export const updateProject = protectedMutation({
  args: {
    projectId: v.id("project"),
    name: v.optional(v.string()),
    organizationAccess: v.optional(organizationAccessValidator),
  },
  handler: async (ctx, args) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectManager(ctx, project, "update project settings");
    await assertProjectAccess(ctx, project);
    await assertProjectPlanAllowsWrites(ctx, project);
    await checkRateLimit(ctx, "write");

    if (args.name !== undefined) {
      const name = validateProjectName(args.name);
      const slug = generateSlug(name);
      await assertUniqueSlug(ctx, project, slug, project._id);
      await ctx.db.patch(project._id, { name, slug, updatedAt: Date.now() });
    }

    if (args.organizationAccess !== undefined) {
      if (project.organizationId === undefined) {
        createError({
          code: ErrorCode.INVALID_OPERATION,
          message: "This project doesn't belong to an organization",
          severity: ErrorSeverity.Low,
        });
      }
      await ctx.db.patch(project._id, {
        organizationAccess: args.organizationAccess,
        updatedAt: Date.now(),
      });
    }

    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: args.name?.trim() ?? project.name,
      userId: ctx.userId,
      action: "project.updated",
      metadata:
        args.organizationAccess === undefined
          ? undefined
          : { organizationAccess: args.organizationAccess },
    });

    return { success: true };
  },
});

const unarchiveProjectResult = v.union(
  v.object({ status: v.literal("success") }),
  v.object({
    status: v.literal("requiresConfirmation"),
    balance: v.number(),
    freeLimit: v.number(),
    message: v.optional(v.string()),
  }),
);

type SetArchivedResult = Infer<typeof unarchiveProjectResult>;

export const _setArchived = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("project"),
    archived: v.boolean(),
    confirmPayment: v.optional(v.boolean()),
  },
  returns: unarchiveProjectResult,
  handler: async (
    ctx,
    { userId, projectId, archived, confirmPayment },
  ): Promise<SetArchivedResult> => {
    const project = await getProjectOrThrow(ctx, projectId);
    const actor = { ...ctx, userId };
    const verb = archived ? "archive projects" : "unarchive projects";

    await assertProjectManager(actor, project, verb);
    await assertProjectAccess(actor, project, { skipArchivedCheck: !archived });

    if (project.isArchived === archived) {
      createError({
        code: ErrorCode.INVALID_OPERATION,
        message: archived ? "Project is already archived" : "Project is not archived",
        severity: ErrorSeverity.Medium,
      });
    }

    if (archived) {
      // An organization's members get access automatically, so their shares stay and are blocked
      // while the project is archived.
      const shares = await listActiveSharesByProject(ctx, projectId);
      if (shares.length > 0 && project.organizationId === undefined) {
        createError({
          code: ErrorCode.INVALID_OPERATION,
          message: `Cannot archive project with ${shares.length} active share(s). Revoke all shares first.`,
          severity: ErrorSeverity.Medium,
        });
      }

      const serviceAccounts = await ctx.db
        .query("serviceAccount")
        .withIndex("by_project_revoked", (q) =>
          q.eq("projectId", projectId).eq("revokedAt", undefined),
        )
        .collect();
      if (serviceAccounts.length > 0) {
        createError({
          code: ErrorCode.INVALID_OPERATION,
          message: `Cannot archive project with ${serviceAccounts.length} active service account(s). Revoke all service accounts first.`,
          severity: ErrorSeverity.Medium,
        });
      }
    } else if (project.organizationId !== undefined) {
      await assertOrganizationCanWrite(ctx, project.organizationId);
      await assertUniqueSlug(ctx, project, project.slug, projectId);
    } else {
      const user = await loadUser(ctx, userId);
      const { isPro, limits } = getPlanState(user);
      assertPlanAllowsWrites(user);
      const count = (await listActiveOwnedProjects(ctx, userId)).length;
      const isPaidProject = count >= limits.includedProjects;
      if (isPaidProject && !isPro) {
        // Only the owner gets here, so the plan is theirs to change.
        limitReachedError("projects", count, limits.includedProjects, ErrorSeverity.High, {
          upgradeUrl: CHOOSE_PLAN_URL,
        });
      }
      await assertUniqueSlug(ctx, project, project.slug, projectId);

      if (isPaidProject && confirmPayment !== true) {
        return {
          status: "requiresConfirmation" as const,
          balance: 0,
          freeLimit: limits.includedProjects,
          message: `Unarchiving this project adds a paid project ($${ADD_ON_PRICES_USD.project}/month). Confirm to proceed.`,
        };
      }
    }

    await ctx.db.patch(projectId, { isArchived: archived, updatedAt: Date.now() });
    await insertActionLog(ctx, {
      projectId,
      projectName: project.name,
      userId,
      action: archived ? "project.archived" : "project.unarchived",
    });
    if (project.organizationId === undefined) await requestUsageSync(ctx, userId);

    log.info(archived ? "Project archived" : "Project unarchived", { projectId, userId });
    return { status: "success" as const };
  },
});

export const archiveProject = protectedAction({
  args: { projectId: v.id("project") },
  handler: async (ctx, { projectId }): Promise<{ success: boolean }> => {
    await checkRateLimit(ctx, "write");
    await ctx.runMutation(internal.project._setArchived, {
      userId: ctx.userId,
      projectId,
      archived: true,
    });
    return { success: true };
  },
});

export const unarchiveProject = protectedAction({
  args: { projectId: v.id("project"), confirmPayment: v.optional(v.boolean()) },
  returns: unarchiveProjectResult,
  handler: async (ctx, { projectId, confirmPayment }): Promise<SetArchivedResult> => {
    await checkRateLimit(ctx, "write");
    return await ctx.runMutation(internal.project._setArchived, {
      userId: ctx.userId,
      projectId,
      archived: false,
      confirmPayment,
    });
  },
});

export const _loadProjectById = internalQuery({
  args: { projectId: v.id("project") },
  returns: doc(schema, "project"),
  handler: async (ctx, args): Promise<Doc<"project">> => getProjectOrThrow(ctx, args.projectId),
});

export const _loadActiveProjectsByOwner = internalQuery({
  args: { ownerId: v.string() },
  returns: v.array(doc(schema, "project")),
  handler: async (ctx, args) => listActiveOwnedProjects(ctx, args.ownerId),
});

export const _rotateProjectKey = internalMutation({
  args: {
    projectId: v.id("project"),
    newEncryptedProjectKey: v.string(),
    newKeyVersion: v.number(),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.projectId, {
      encryptedProjectKey: args.newEncryptedProjectKey,
      keyVersion: args.newKeyVersion,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});
