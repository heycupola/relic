import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { findActiveShare, insertActionLog } from "./data";
import { createError, ErrorCode } from "./errors";
import { ErrorSeverity } from "./types";

const MAX_ACTIVE_PROTECTED_GRANTS = 50;

export type ProtectedReadAuthorization = {
  id: Id<"accessRequest">;
  via: "approval" | "break_glass";
  approverId: string;
  expiresAt: number;
};

export function isEnvironmentProtected(
  environment: Pick<Doc<"environment">, "isProtected">,
): boolean {
  return environment.isProtected === true;
}

/** Every account that owns the project. Kept as a list so co-owners notify together later. */
export function projectOwnerIds(project: Pick<Doc<"project">, "ownerId">): string[] {
  return [...new Set([project.ownerId])];
}

export function requestKind(
  request: Pick<Doc<"accessRequest">, "kind">,
): "secrets" | "protected_read" {
  return request.kind ?? "secrets";
}

function deny(message: string): never {
  createError({
    code: ErrorCode.PROTECTED_ENVIRONMENT_ACCESS_REQUIRED,
    message,
    severity: ErrorSeverity.Medium,
  });
}

async function isActiveProjectMember(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  userId: string,
): Promise<boolean> {
  if (project.ownerId === userId) return true;
  return (await findActiveShare(ctx, project._id, userId)) !== null;
}

function coversKeys(
  request: Pick<Doc<"accessRequest">, "keys" | "allKeys">,
  keys: readonly string[],
): boolean {
  if (request.allKeys === true) return true;
  if (keys.length === 0) return true;
  const allowed = new Set(request.keys);
  return keys.every((key) => allowed.has(key));
}

async function activeProtectedGrants(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  now: number,
): Promise<Doc<"accessRequest">[]> {
  const rows = await ctx.db
    .query("accessRequest")
    .withIndex("by_requester_open", (q) =>
      q.eq("requesterId", userId).eq("status", "approved").gt("openUntil", now),
    )
    .order("desc")
    .take(MAX_ACTIVE_PROTECTED_GRANTS);
  return rows.filter((row) => requestKind(row) === "protected_read" && (row.expiresAt ?? 0) > now);
}

function locationMatches(
  request: Doc<"accessRequest">,
  input: {
    project: Doc<"project">;
    environment: Doc<"environment">;
    folderId?: Id<"folder">;
  },
): boolean {
  return (
    request.projectId === input.project._id &&
    request.environmentId === input.environment._id &&
    (request.folderId ?? null) === (input.folderId ?? null)
  );
}

function inactiveReason(request: Doc<"accessRequest">, now: number): string | null {
  if (request.status === "approved") {
    return (request.expiresAt ?? 0) > now ? null : "This grant has expired.";
  }
  if (request.status === "invalidated") {
    return "This grant was invalidated. Request access again.";
  }
  if (request.status === "revoked") return "This grant was revoked.";
  if (request.status === "denied") return "This request was denied.";
  if (request.status === "cancelled") return "This request was withdrawn.";
  return "This request has not been approved yet.";
}

function guidance(environment: Doc<"environment">): string {
  const location = environment.name;
  return `Environment ${location} is protected. Request time-limited access from another project member with \`relic access request -e ${location} --all\`, or create a break-glass override with \`relic access override -e ${location} --all --reason "..."\`.`;
}

async function assertApproverStillMember(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  request: Doc<"accessRequest">,
): Promise<void> {
  const approverId = request.approvedBy ?? project.ownerId;
  if (!(await isActiveProjectMember(ctx, project, approverId))) {
    deny("The member who approved this grant no longer has access. Request access again.");
  }
}

/**
 * Finds the grant authorizing a protected-environment read, throws when the environment is
 * protected and no valid grant covers the request, and records the use in the audit log.
 * Returns null when the environment is not protected.
 */
export async function consumeProtectedRead(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  input: {
    userId: string;
    project: Doc<"project">;
    environment: Doc<"environment">;
    folderId?: Id<"folder">;
    folderName?: string;
    keys: readonly string[];
    authorizationId?: string;
    now: number;
  },
): Promise<ProtectedReadAuthorization | null> {
  if (!isEnvironmentProtected(input.environment)) return null;

  let request: Doc<"accessRequest"> | null = null;
  if (input.authorizationId !== undefined) {
    const id = ctx.db.normalizeId("accessRequest", input.authorizationId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.requesterId !== input.userId) {
      deny("That access grant was not found for your account.");
    }
    if (requestKind(row) !== "protected_read") {
      deny("That grant is not a protected environment grant.");
    }
    const inactive = inactiveReason(row, input.now);
    if (inactive) deny(inactive);
    if (!locationMatches(row, input)) {
      deny("This grant is for a different environment or folder.");
    }
    if (!coversKeys(row, input.keys)) {
      deny("This grant does not cover all the requested keys. Request access for those keys.");
    }
    request = row;
  } else {
    const candidates = (await activeProtectedGrants(ctx, input.userId, input.now)).filter((row) =>
      locationMatches(row, input),
    );
    request = candidates.find((row) => coversKeys(row, input.keys)) ?? null;
    if (!request) {
      if (candidates.length > 0) {
        deny(
          "No active grant covers all the requested keys. Request access for those keys, or create a break-glass override.",
        );
      }
      deny(guidance(input.environment));
    }
  }

  await assertApproverStillMember(ctx, input.project, request);

  const expiresAt = request.expiresAt ?? input.now;
  const authorization: ProtectedReadAuthorization = {
    id: request._id,
    via: request.via ?? "approval",
    approverId: request.approvedBy ?? input.project.ownerId,
    expiresAt,
  };

  await ctx.db.patch(request._id, {
    fetchCount: request.fetchCount + 1,
    lastFetchedAt: input.now,
    updatedAt: input.now,
  });
  await insertActionLog(ctx, {
    projectId: input.project._id,
    projectName: input.project.name,
    userId: input.userId,
    action: "access.grant_used",
    environmentId: input.environment._id,
    environmentName: input.environment.name,
    metadata: {
      accessRequestId: request._id,
      accessKind: "protected_read",
      requesterId: input.userId,
      approverId: authorization.approverId,
      accessVia: authorization.via,
      allKeys: request.allKeys === true,
      keyCount: input.keys.length,
      grantExpiresAt: expiresAt,
      folderId: input.folderId,
      folderName: input.folderName,
      reason: authorization.via === "break_glass" ? request.reason : undefined,
    },
  });

  return authorization;
}
