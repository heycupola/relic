import { v } from "convex/values";
import { MAX_SERVICE_ACCOUNTS_PER_PROJECT } from "./lib/plans";
import { findUser, getProjectOrThrow, insertActionLog } from "./lib/data";
import { doc } from "convex-helpers/validators";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { assertProjectAccess, assertProjectManager, getProjectPlanState } from "./lib/access";
import {
  createError,
  credentialFailure,
  credentialFailureValidator,
  ErrorCode,
} from "./lib/errors";
import { createLogger } from "./lib/logger";
import { validateAudience, validateIssuerUrl, validateSubjectPattern } from "./lib/oidc";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { checkRateLimit } from "./lib/rateLimit";
import {
  EmailKind,
  ErrorSeverity,
  type ProtectedMutationCtx,
  type ProtectedQueryCtx,
} from "./lib/types";
import schema from "./schema";

const log = createLogger("serviceAccount");

const MAX_EXPIRATION_MS = 365 * 24 * 60 * 60 * 1000;

function assertValidOidcPolicy(issuer?: string, subjectPattern?: string, audience?: string): void {
  const problem =
    (issuer !== undefined ? validateIssuerUrl(issuer) : null) ??
    (subjectPattern !== undefined ? validateSubjectPattern(subjectPattern) : null) ??
    (audience !== undefined ? validateAudience(audience) : null);
  if (problem) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: problem,
      severity: ErrorSeverity.Low,
    });
  }
}

function assertOidcAudienceRequired(
  issuer: string | undefined,
  audience: string | undefined,
): void {
  if (!issuer) return;
  if (audience === undefined || validateAudience(audience) !== null) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "OIDC audience is required when an OIDC policy is configured",
      severity: ErrorSeverity.Low,
    });
  }
}

async function assertPlanCovers(
  ctx: ProtectedMutationCtx,
  project: Doc<"project">,
  personalMessage: string,
): Promise<void> {
  if ((await getProjectPlanState(ctx, project))?.isPro) return;
  createError({
    code:
      project.organizationId === undefined
        ? ErrorCode.PRO_PLAN_REQUIRED
        : ErrorCode.TEAM_PLAN_REQUIRED,
    message: project.organizationId === undefined ? personalMessage : undefined,
    severity: ErrorSeverity.Medium,
  });
}

/** The accounts that count for the maximum of a project: neither revoked nor expired. */
export async function countActiveServiceAccounts(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
  now = Date.now(),
): Promise<number> {
  const accounts = await ctx.db
    .query("serviceAccount")
    .withIndex("by_project_revoked", (q) => q.eq("projectId", projectId).eq("revokedAt", undefined))
    .collect();
  return accounts.filter((sa) => !sa.expiresAt || sa.expiresAt >= now).length;
}

export const createServiceAccount = protectedMutation({
  args: {
    projectId: v.id("project"),
    name: v.string(),
    publicKey: v.string(),
    encryptedPrivateKey: v.string(),
    salt: v.string(),
    encryptedProjectKey: v.string(),
    hashedToken: v.string(),
    tokenPrefix: v.string(),
    expiresAt: v.optional(v.number()),
    oidcIssuer: v.optional(v.string()),
    oidcSubjectPattern: v.optional(v.string()),
    oidcAudience: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args: {
      projectId: Id<"project">;
      name: string;
      publicKey: string;
      encryptedPrivateKey: string;
      salt: string;
      encryptedProjectKey: string;
      hashedToken: string;
      tokenPrefix: string;
      expiresAt?: number;
      oidcIssuer?: string;
      oidcSubjectPattern?: string;
      oidcAudience?: string;
    },
  ): Promise<{ id: Id<"serviceAccount">; tokenPrefix: string }> => {
    await checkRateLimit(ctx, "write");

    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    await assertProjectManager(ctx, project, "create service accounts for this project");
    await assertPlanCovers(ctx, project, "Service accounts require a Pro plan.");

    if (!args.name || args.name.trim().length === 0) {
      throw createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "Service account name is required",
        severity: ErrorSeverity.Low,
      });
    }

    if (args.oidcIssuer && !args.oidcSubjectPattern) {
      throw createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "OIDC subject pattern is required when issuer is specified",
        severity: ErrorSeverity.Low,
      });
    }

    if (!args.oidcIssuer && args.oidcSubjectPattern) {
      throw createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "OIDC issuer is required when subject pattern is specified",
        severity: ErrorSeverity.Low,
      });
    }

    assertOidcAudienceRequired(args.oidcIssuer, args.oidcAudience);
    assertValidOidcPolicy(args.oidcIssuer, args.oidcSubjectPattern, args.oidcAudience);

    const now = Date.now();

    if (args.expiresAt !== undefined) {
      if (args.expiresAt <= now) {
        throw createError({
          code: ErrorCode.INVALID_ARGUMENTS,
          message: "Expiration must be in the future",
          severity: ErrorSeverity.Low,
        });
      }
      if (args.expiresAt > now + MAX_EXPIRATION_MS) {
        throw createError({
          code: ErrorCode.INVALID_ARGUMENTS,
          message: "Expiration cannot exceed 365 days",
          severity: ErrorSeverity.Low,
        });
      }
    }

    const active = await countActiveServiceAccounts(ctx, args.projectId, now);
    if (active >= MAX_SERVICE_ACCOUNTS_PER_PROJECT) {
      throw createError({
        code: ErrorCode.RATE_LIMIT_EXCEEDED,
        message: `Maximum ${MAX_SERVICE_ACCOUNTS_PER_PROJECT} active service accounts per project`,
        severity: ErrorSeverity.Medium,
        metadata: { limit: MAX_SERVICE_ACCOUNTS_PER_PROJECT },
      });
    }

    const existingToken = await ctx.db
      .query("serviceAccount")
      .withIndex("by_hashedToken", (q) => q.eq("hashedToken", args.hashedToken))
      .unique();
    if (existingToken) {
      throw createError({
        code: ErrorCode.RESOURCE_ALREADY_EXISTS,
        message: "Token collision detected. Please retry.",
        severity: ErrorSeverity.High,
      });
    }

    const saId = await ctx.db.insert("serviceAccount", {
      projectId: args.projectId,
      name: args.name.trim(),
      publicKey: args.publicKey,
      encryptedPrivateKey: args.encryptedPrivateKey,
      salt: args.salt,
      encryptedProjectKey: args.encryptedProjectKey,
      hashedToken: args.hashedToken,
      tokenPrefix: args.tokenPrefix,
      createdBy: ctx.userId,
      oidcIssuer: args.oidcIssuer,
      oidcSubjectPattern: args.oidcSubjectPattern,
      oidcAudience: args.oidcAudience,
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.runMutation(internal.actionLog._insertActionLog, {
      projectId: args.projectId,
      projectName: project.name,
      userId: ctx.userId,
      action: "serviceaccount.created",
      metadata: { apiKeyPrefix: args.tokenPrefix },
    });

    const creator = await findUser(ctx, ctx.userId);
    for (const userId of new Set([ctx.userId, project.ownerId])) {
      await queueEmail(ctx, userId === ctx.userId ? creator : await findUser(ctx, userId), {
        kind: EmailKind.CredentialCreated,
        type: "service-account",
        name: args.name.trim(),
        projectName: project.name,
        creatorEmail: creator?.email,
        expiresAt: args.expiresAt,
        createdAt: now,
      });
    }

    log.info("Service account created", {
      serviceAccountId: saId,
      projectId: args.projectId,
      userId: ctx.userId,
      hasOidc: !!args.oidcIssuer,
    });

    return { id: saId, tokenPrefix: args.tokenPrefix };
  },
});

export const updateOidcPolicy = protectedMutation({
  args: {
    serviceAccountId: v.id("serviceAccount"),
    oidcIssuer: v.optional(v.union(v.string(), v.null())),
    oidcSubjectPattern: v.optional(v.union(v.string(), v.null())),
    oidcAudience: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx: ProtectedMutationCtx, args) => {
    await checkRateLimit(ctx, "write");

    const sa = await ctx.db.get(args.serviceAccountId);
    if (!sa) {
      throw createError({
        code: ErrorCode.REQUEST_NOT_FOUND,
        message: "Service account not found",
        severity: ErrorSeverity.Medium,
      });
    }

    const project = await getProjectOrThrow(ctx, sa.projectId);

    await assertProjectManager(ctx, project, "update OIDC policy for this service account");
    await assertPlanCovers(ctx, project, "OIDC trust policies require a Pro plan.");

    if (sa.revokedAt) {
      throw createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Cannot update OIDC policy on a revoked service account",
        severity: ErrorSeverity.Medium,
      });
    }

    const newIssuer = args.oidcIssuer === null ? undefined : (args.oidcIssuer ?? sa.oidcIssuer);
    const newSubject =
      args.oidcSubjectPattern === null
        ? undefined
        : (args.oidcSubjectPattern ?? sa.oidcSubjectPattern);
    const newAudience =
      args.oidcAudience === null ? undefined : (args.oidcAudience ?? sa.oidcAudience);

    if (newIssuer && !newSubject) {
      throw createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "OIDC subject pattern is required when issuer is specified",
        severity: ErrorSeverity.Low,
      });
    }

    if (!newIssuer && newSubject) {
      throw createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "OIDC issuer is required when subject pattern is specified",
        severity: ErrorSeverity.Low,
      });
    }

    // New and updated OIDC policies must include an audience. Legacy rows without
    // audience still authenticate (warn-only) until the planned hard-fail lands.
    assertOidcAudienceRequired(newIssuer, newAudience);

    // Only newly supplied values are checked for format, so legacy patterns stay editable piecemeal.
    assertValidOidcPolicy(
      typeof args.oidcIssuer === "string" ? args.oidcIssuer : undefined,
      typeof args.oidcSubjectPattern === "string" ? args.oidcSubjectPattern : undefined,
      typeof args.oidcAudience === "string" ? args.oidcAudience : undefined,
    );

    await ctx.db.replace(sa._id, {
      ...sa,
      oidcIssuer: newIssuer,
      oidcSubjectPattern: newSubject,
      oidcAudience: newAudience,
      updatedAt: Date.now(),
    });

    await ctx.runMutation(internal.actionLog._insertActionLog, {
      projectId: sa.projectId,
      projectName: project.name,
      userId: ctx.userId,
      action: "serviceaccount.oidc_updated",
      metadata: { apiKeyPrefix: sa.tokenPrefix },
    });

    log.info("OIDC policy updated", {
      serviceAccountId: sa._id,
      projectId: sa.projectId,
      userId: ctx.userId,
      hasOidc: !!newIssuer,
    });

    return { success: true };
  },
});

export const listServiceAccounts = protectedQuery({
  args: {
    projectId: v.id("project"),
  },
  handler: async (ctx: ProtectedQueryCtx, args: { projectId: Id<"project"> }) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);

    await assertProjectManager(ctx, project, "list service accounts for this project");

    const accounts = await ctx.db
      .query("serviceAccount")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .collect();

    return accounts.map((sa) => ({
      id: sa._id,
      name: sa.name,
      publicKey: sa.publicKey,
      tokenPrefix: sa.tokenPrefix,
      oidcIssuer: sa.oidcIssuer,
      oidcSubjectPattern: sa.oidcSubjectPattern,
      oidcAudience: sa.oidcAudience,
      expiresAt: sa.expiresAt,
      revokedAt: sa.revokedAt,
      lastUsedAt: sa.lastUsedAt,
      createdAt: sa.createdAt,
    }));
  },
});

/** Callers check first that the person manages the project and that the account is not revoked. */
export async function revokeAccount(
  ctx: Pick<ProtectedMutationCtx, "db" | "scheduler" | "userId">,
  project: Doc<"project">,
  sa: Doc<"serviceAccount">,
): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(sa._id, { revokedAt: now, updatedAt: now });
  await insertActionLog(ctx, {
    projectId: sa.projectId,
    projectName: project.name,
    userId: ctx.userId,
    action: "serviceaccount.revoked",
    metadata: { apiKeyPrefix: sa.tokenPrefix },
  });
  log.info("Service account revoked", {
    serviceAccountId: sa._id,
    projectId: sa.projectId,
    userId: ctx.userId,
  });
}

export const revokeServiceAccount = protectedMutation({
  args: {
    serviceAccountId: v.id("serviceAccount"),
  },
  handler: async (ctx: ProtectedMutationCtx, args: { serviceAccountId: Id<"serviceAccount"> }) => {
    await checkRateLimit(ctx, "write");

    const sa = await ctx.db.get(args.serviceAccountId);
    if (!sa) {
      throw createError({
        code: ErrorCode.REQUEST_NOT_FOUND,
        message: "Service account not found",
        severity: ErrorSeverity.Medium,
      });
    }

    const project = await getProjectOrThrow(ctx, sa.projectId);

    await assertProjectManager(ctx, project, "revoke this service account");

    if (sa.revokedAt) {
      throw createError({
        code: ErrorCode.INVALID_OPERATION,
        message: "Service account is already revoked",
        severity: ErrorSeverity.Low,
      });
    }

    await revokeAccount(ctx, project, sa);

    return { success: true };
  },
});

export const _validateServiceToken = internalMutation({
  args: {
    hashedToken: v.string(),
    clientIp: v.optional(v.string()),
  },
  // Failures are returned rather than thrown so the rate-limit consumption above commits.
  returns: v.union(
    credentialFailureValidator,
    v.object({
      ok: v.literal(true),
      serviceAccountId: v.id("serviceAccount"),
      projectId: v.id("project"),
      encryptedPrivateKey: v.string(),
      salt: v.string(),
      encryptedProjectKey: v.string(),
      publicKey: v.string(),
      oidcIssuer: v.optional(v.string()),
      oidcSubjectPattern: v.optional(v.string()),
      oidcAudience: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const rateLimitKey = args.clientIp ?? "unknown";
    await checkRateLimit(ctx, "read", `sa:${rateLimitKey}`);

    const sa = await ctx.db
      .query("serviceAccount")
      .withIndex("by_hashedToken", (q) => q.eq("hashedToken", args.hashedToken))
      .unique();

    if (!sa) {
      return credentialFailure(ErrorCode.UNAUTHORIZED, "Invalid service token");
    }

    if (sa.revokedAt) {
      return credentialFailure(ErrorCode.UNAUTHORIZED, "Service account has been revoked");
    }

    if (sa.expiresAt && sa.expiresAt < Date.now()) {
      return credentialFailure(ErrorCode.UNAUTHORIZED, "Service account token has expired");
    }

    const project = await ctx.db.get(sa.projectId);
    if (!project) {
      return credentialFailure(ErrorCode.PROJECT_NOT_FOUND, "Project not found");
    }

    if (project.isArchived) {
      return credentialFailure(ErrorCode.PROJECT_INACCESSIBLE, "Project is archived");
    }

    const plan = await getProjectPlanState(ctx, project);
    if (!plan || (!plan.isPro && !plan.inGracePeriod)) {
      return project.organizationId === undefined
        ? credentialFailure(
            ErrorCode.PRO_PLAN_REQUIRED,
            "Service accounts require the project owner to have a Pro plan.",
          )
        : credentialFailure(
            ErrorCode.TEAM_PLAN_REQUIRED,
            "Service accounts require the organization to have an active plan.",
          );
    }

    await ctx.db.patch(sa._id, { lastUsedAt: Date.now() });

    return {
      ok: true as const,
      serviceAccountId: sa._id,
      projectId: sa.projectId,
      encryptedPrivateKey: sa.encryptedPrivateKey,
      salt: sa.salt,
      encryptedProjectKey: sa.encryptedProjectKey,
      publicKey: sa.publicKey,
      oidcIssuer: sa.oidcIssuer,
      oidcSubjectPattern: sa.oidcSubjectPattern,
      oidcAudience: sa.oidcAudience,
    };
  },
});

export const _loadActiveServiceAccountsByProject = internalQuery({
  args: {
    projectId: v.id("project"),
  },
  returns: v.array(doc(schema, "serviceAccount")),
  handler: async (ctx, args) => {
    return await ctx.db
      .query("serviceAccount")
      .withIndex("by_project_revoked", (q) =>
        q.eq("projectId", args.projectId).eq("revokedAt", undefined),
      )
      .collect();
  },
});

export const _updateServiceAccountProjectKey = internalMutation({
  args: {
    serviceAccountId: v.id("serviceAccount"),
    newEncryptedProjectKey: v.string(),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.serviceAccountId, {
      encryptedProjectKey: args.newEncryptedProjectKey,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});
