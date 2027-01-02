import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getProjectPlanState, isUnlockedByOwnerPlan } from "./lib/access";
import {
  ACCESS_REQUEST_LIST_BYTES,
  ACCESS_REQUEST_LIST_LIMIT,
  type AccessRequestEndReason,
  accessRequestEndReasonValidator,
  DEFAULT_BREAK_GLASS_DURATION_MS,
  DEFAULT_GRANT_DURATION_MS,
  type EffectiveAccessRequestStatus,
  fingerprintPublicKey,
  GRANT_EXPIRY_SKEW_MS,
  GRANT_PURGE_BATCH_SIZE,
  isKeyFingerprint,
  isValidBreakGlassDuration,
  isValidGrantDuration,
  MAX_BREAK_GLASS_DURATION_MS,
  MAX_GRANT_DURATION_MS,
  MAX_GRANT_PAYLOAD_LENGTH,
  MAX_PENDING_REQUESTS_PER_PROJECT,
  MAX_PENDING_REQUESTS_PER_REQUESTER,
  MAX_REQUESTS_PER_REQUESTER_PER_DAY,
  MIN_GRANT_DURATION_MS,
  PENDING_REQUEST_TTL_MS,
  validateLocationName,
  validateOverrideReason,
  validateRequestReason,
  validateRequestSelection,
} from "./lib/accessRequestSchema";
import { hashKey } from "./lib/crypto";
import {
  type ActionLogEntry,
  findActiveShare,
  findUser,
  insertActionLog,
  listActiveSharesByProject,
  listActiveSharesByUser,
  loadUser,
  type User,
} from "./lib/data";
import {
  type CredentialFailure,
  createError,
  credentialFailure,
  credentialFailureValidator,
  ErrorCode,
  permissionError,
} from "./lib/errors";
import { generateSlug } from "./lib/helpers";
import { createLogger } from "./lib/logger";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { queueEmail } from "./lib/notify";
import { isEnvironmentProtected, projectOwnerIds, requestKind } from "./lib/protectedEnvironment";
import { checkRateLimit } from "./lib/rateLimit";
import {
  EmailKind,
  ErrorSeverity,
  type ProtectedMutationCtx,
  type ProtectedQueryCtx,
} from "./lib/types";
import { recordServerUse } from "./lib/usage";

const log = createLogger("accessRequest");

const DAY_MS = 24 * 60 * 60 * 1000;
const SYSTEM_ACTOR = "system";
const MAX_LISTED_MISSING_KEYS = 5;
const CASCADE_DEFAULT_LIMIT = 500;
const MAX_NOTIFIED_REVIEWERS = 10;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
// @repo/crypto wrapAESKeyWithRSA: RSA-OAEP-2048 over a raw AES-256 key is 256 bytes of base64.
const RSA_WRAPPED_AES_KEY = /^[A-Za-z0-9+/]{342}==$/;
// AES-GCM output from @repo/crypto is a 12-byte IV plus at least the 16-byte tag.
const MIN_PAYLOAD_LENGTH = 40;

type Actor = Pick<QueryCtx, "db" | "runQuery"> & { userId: string };
type AccessRequest = Doc<"accessRequest">;

function invalidArguments(message: string): never {
  createError({ code: ErrorCode.INVALID_ARGUMENTS, message, severity: ErrorSeverity.Low });
}

/** Markers for a client, beside a code that several refusals share and whatever the sentence says. */
interface RefusalMarkers {
  /** The request was already decided, withdrawn or has expired. */
  requestClosed?: true;
  /** The caller's own account has no encryption keys yet. */
  noKeys?: true;
}

function invalidOperation(message: string, markers: RefusalMarkers = {}): never {
  createError({
    code: ErrorCode.INVALID_OPERATION,
    message,
    severity: ErrorSeverity.Low,
    metadata: { ...markers },
  });
}

function invalidState(message: string, markers: RefusalMarkers = {}): never {
  createError({
    code: ErrorCode.INVALID_RESOURCE_STATE,
    message,
    severity: ErrorSeverity.Medium,
    metadata: { ...markers },
  });
}

/** The marker tells a client to show the review again, whatever it does with the sentence. */
function changedDuringReview(message: string): never {
  createError({
    code: ErrorCode.INVALID_RESOURCE_STATE,
    message,
    severity: ErrorSeverity.Medium,
    metadata: { reviewChanged: true },
  });
}

function requestNotFound(): never {
  createError({
    code: ErrorCode.REQUEST_NOT_FOUND,
    message: "Access request not found",
    severity: ErrorSeverity.Low,
  });
}

/** One answer for missing, archived and non-accepting projects, so outsiders can't tell them apart. */
function projectUnavailable(): never {
  createError({
    code: ErrorCode.PROJECT_NOT_FOUND,
    message: "Project not found or not accepting access requests",
    severity: ErrorSeverity.Low,
  });
}

export function effectiveStatus(
  request: Pick<AccessRequest, "status" | "pendingUntil" | "expiresAt">,
  now: number,
): EffectiveAccessRequestStatus {
  if (request.status === "pending" && now >= request.pendingUntil) return "expired";
  if (request.status === "approved" && (request.expiresAt ?? 0) <= now) return "expired";
  return request.status;
}

/** Exact name or slug, ignoring case only: never punctuation or whitespace the slug drops. */
function namesMatch(requested: string, doc: { name: string; slug: string }): boolean {
  const folded = requested.toLowerCase();
  return folded === doc.name.toLowerCase() || folded === doc.slug;
}

function userLookup(ctx: Pick<QueryCtx, "db" | "runQuery">) {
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

async function loadRequest(ctx: Pick<QueryCtx, "db">, requestId: string): Promise<AccessRequest> {
  const id = ctx.db.normalizeId("accessRequest", requestId);
  const request = id ? await ctx.db.get(id) : null;
  if (!request) requestNotFound();
  return request;
}

/**
 * A sealed snapshot request is reviewed only by the project owner. A protected-environment
 * read is reviewed by any other active project member (owner or collaborator). The requester
 * learns only that they can't act, anyone else sees not found.
 */
async function loadRequestAsReviewer(
  ctx: Actor,
  requestId: string,
  action: string,
): Promise<{ request: AccessRequest; project: Doc<"project"> }> {
  const request = await loadRequest(ctx, requestId);
  const project = await ctx.db.get(request.projectId);
  if (project) {
    if (requestKind(request) === "protected_read" && request.requesterId === ctx.userId) {
      permissionError(`${action}; a second project member must approve it`, ErrorSeverity.Medium);
    }
    if (request.ownerId === ctx.userId && project.ownerId === ctx.userId) {
      return { request, project };
    }
    if (
      requestKind(request) === "protected_read" &&
      (await findActiveShare(ctx, project._id, ctx.userId))
    ) {
      return { request, project };
    }
  }
  if (request.requesterId === ctx.userId) {
    permissionError(`${action}; only the project owner can`, ErrorSeverity.Medium);
  }
  requestNotFound();
}

/** The owner reviews requests. An owner's own protected read needs one of the other members. */
async function notifyReviewers(
  ctx: ProtectedMutationCtx,
  project: Doc<"project">,
  request: AccessRequest,
  requester: User,
) {
  const reviewerIds =
    project.ownerId !== request.requesterId
      ? projectOwnerIds(project)
      : (await listActiveSharesByProject(ctx, project._id))
          .slice(0, MAX_NOTIFIED_REVIEWERS)
          .map((share) => share.userId);
  for (const reviewerId of reviewerIds) {
    await queueEmail(ctx, await findUser(ctx, reviewerId), {
      kind: EmailKind.AccessRequested,
      requestId: request._id,
      projectName: project.name,
      environmentName: request.environmentName,
      folderName: request.folderName,
      requesterName: requester.name || requester.email,
      requesterEmail: requester.email,
      keys: request.keys,
      durationMs: request.requestedDurationMs,
      reason: request.reason,
    });
  }
}

async function notifyRequester(
  ctx: ProtectedMutationCtx,
  project: Doc<"project">,
  request: AccessRequest,
  decision: "approved" | "denied" | "revoked",
  expiresAt?: number,
) {
  const decider = await findUser(ctx, ctx.userId);
  await queueEmail(ctx, await findUser(ctx, request.requesterId), {
    kind: EmailKind.AccessDecided,
    requestId: request._id,
    projectName: project.name,
    environmentName: request.environmentName,
    folderName: request.folderName,
    decision,
    deciderName: decider?.name || decider?.email || "A project member",
    isProtectedRead: requestKind(request) === "protected_read",
    expiresAt,
  });
}

async function isActiveMember(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  userId: string,
): Promise<boolean> {
  if (project.ownerId === userId) return true;
  return (await findActiveShare(ctx, project._id, userId)) !== null;
}

/** Resolves an environment/folder for a project member who knows the project's names. */
async function resolveMemberLocation(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  environmentName: string,
  folderName: string | undefined,
): Promise<{
  environment: Doc<"environment">;
  folder: Doc<"folder"> | null;
} | null> {
  const environment = await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) =>
      q.eq("projectId", project._id).eq("slug", generateSlug(environmentName)),
    )
    .first();
  if (!environment || !namesMatch(environmentName, environment)) return null;

  let folder: Doc<"folder"> | null = null;
  if (folderName !== undefined) {
    const matches = (
      await ctx.db
        .query("folder")
        .withIndex("by_environment_and_slug", (q) =>
          q.eq("environmentId", environment._id).eq("slug", generateSlug(folderName)),
        )
        .take(2)
    ).filter((candidate) => namesMatch(folderName, candidate));
    if (matches.length !== 1) return null;
    folder = matches[0]!;
  }
  return { environment, folder };
}

function auditGrant(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  project: Doc<"project">,
  action: "access.grant_approved" | "access.grant_revoked" | "access.override_created",
  request: AccessRequest,
  actorId: string,
  environmentName: string,
  environmentId: Id<"environment"> | undefined,
  metadata: Partial<NonNullable<ActionLogEntry["metadata"]>> = {},
): Promise<Id<"actionLog">> {
  return insertActionLog(ctx, {
    projectId: project._id,
    projectName: project.name,
    userId: actorId,
    action,
    environmentId,
    environmentName,
    metadata: {
      accessRequestId: request._id,
      accessKind: requestKind(request),
      requesterId: request.requesterId,
      approverId: request.approvedBy ?? request.ownerId,
      accessVia: request.via ?? "approval",
      allKeys: request.allKeys === true,
      keyCount: request.keys.length,
      grantExpiresAt: request.expiresAt,
      ...metadata,
    },
  });
}

type Scope =
  | { kind: "requester"; id: string }
  | { kind: "project"; id: Id<"project"> }
  | { kind: "owner"; id: string };

/** Live requests in one status, latest deadline first; expired ones fall out of the range. */
async function listOpen(
  ctx: Pick<QueryCtx, "db">,
  scope: Scope,
  status: "pending" | "approved",
  now: number,
  limit: number,
): Promise<AccessRequest[]> {
  const table = ctx.db.query("accessRequest");
  const query =
    scope.kind === "requester"
      ? table.withIndex("by_requester_open", (q) =>
          q.eq("requesterId", scope.id).eq("status", status).gt("openUntil", now),
        )
      : scope.kind === "project"
        ? table.withIndex("by_project_open", (q) =>
            q.eq("projectId", scope.id).eq("status", status).gt("openUntil", now),
          )
        : table.withIndex("by_owner_open", (q) =>
            q.eq("ownerId", scope.id).eq("status", status).gt("openUntil", now),
          );
  return await query.order("desc").take(limit);
}

/** Newest requests in any status. */
async function listRecent(
  ctx: Pick<QueryCtx, "db">,
  scope: Scope,
  limit: number,
): Promise<AccessRequest[]> {
  const table = ctx.db.query("accessRequest");
  const query =
    scope.kind === "requester"
      ? table.withIndex("by_requester", (q) => q.eq("requesterId", scope.id))
      : scope.kind === "project"
        ? table.withIndex("by_project", (q) => q.eq("projectId", scope.id))
        : table.withIndex("by_owner", (q) => q.eq("ownerId", scope.id));
  return await query.order("desc").take(limit);
}

async function loadGrant(ctx: Pick<QueryCtx, "db">, requestId: Id<"accessRequest">) {
  return await ctx.db
    .query("accessGrant")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .first();
}

async function deleteGrants(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  requestId: Id<"accessRequest">,
): Promise<number> {
  const grants = await ctx.db
    .query("accessGrant")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .take(4);
  for (const grant of grants) await ctx.db.delete(grant._id);
  return grants.length;
}

async function loadSelectedSecrets(
  ctx: Pick<QueryCtx, "db">,
  environmentId: Id<"environment">,
  folderId: Id<"folder"> | undefined,
  keys: readonly string[],
): Promise<{ secrets: Doc<"secret">[]; missingKeys: string[] }> {
  const secrets: Doc<"secret">[] = [];
  const missingKeys: string[] = [];
  for (const key of keys) {
    const secret = await ctx.db
      .query("secret")
      .withIndex("by_env_folder_key", (q) =>
        q
          .eq("environmentId", environmentId)
          .eq("folderId", folderId)
          .eq("key", key)
          .eq("isDeleted", false),
      )
      .first();
    if (secret) secrets.push(secret);
    else missingKeys.push(key);
  }
  return { secrets, missingKeys };
}

type SourceResolution =
  | {
      ok: true;
      environment: Doc<"environment">;
      folder: Doc<"folder"> | null;
      secrets: Doc<"secret">[];
    }
  | {
      ok: false;
      problem: string;
      missingKeys: string[];
      environment: Doc<"environment"> | null;
      folder: Doc<"folder"> | null;
    };

/** Resolves the names a requester typed; only ever called for the project owner. */
async function resolveRequestedSource(
  ctx: Pick<QueryCtx, "db">,
  project: Doc<"project">,
  request: AccessRequest,
): Promise<SourceResolution> {
  const unresolved = (
    problem: string,
    environment: Doc<"environment"> | null = null,
    folder: Doc<"folder"> | null = null,
    missingKeys: string[] = [],
  ) => ({ ok: false as const, problem, missingKeys, environment, folder });

  const environment = await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) =>
      q.eq("projectId", project._id).eq("slug", generateSlug(request.environmentName)),
    )
    .first();
  if (!environment || !namesMatch(request.environmentName, environment)) {
    return unresolved(`No environment is named exactly "${request.environmentName}"`);
  }

  let folder: Doc<"folder"> | null = null;
  if (request.folderName !== undefined) {
    const folderName = request.folderName;
    const matches = (
      await ctx.db
        .query("folder")
        .withIndex("by_environment_and_slug", (q) =>
          q.eq("environmentId", environment._id).eq("slug", generateSlug(folderName)),
        )
        .take(2)
    ).filter((candidate) => namesMatch(folderName, candidate));
    if (matches.length !== 1) {
      return unresolved(
        matches.length === 0
          ? `No folder in ${environment.name} is named exactly "${folderName}"`
          : `Folder "${folderName}" is ambiguous in ${environment.name}`,
        environment,
      );
    }
    folder = matches[0]!;
  }

  // A protected read authorizes names in a location; those names may be deleted or all keys.
  if (requestKind(request) === "protected_read") {
    return { ok: true, environment, folder, secrets: [] };
  }

  const { secrets, missingKeys } = await loadSelectedSecrets(
    ctx,
    environment._id,
    folder?._id,
    request.keys,
  );
  if (missingKeys.length > 0) {
    const listed = missingKeys.slice(0, MAX_LISTED_MISSING_KEYS).join(", ");
    const more = missingKeys.length > MAX_LISTED_MISSING_KEYS ? ", ..." : "";
    return unresolved(
      `Missing in ${environment.name}${folder ? `/${folder.name}` : ""}: ${listed}${more}`,
      environment,
      folder,
      missingKeys,
    );
  }

  const stale = secrets.find((secret) => secret.encryptionKeyVersion !== project.keyVersion);
  if (stale) {
    return unresolved(
      `${stale.key} is not encrypted with the current project key`,
      environment,
      folder,
    );
  }

  return { ok: true, environment, folder, secrets };
}

/** Changes when the key version, location, or any selected secret's identity or ciphertext changes. */
async function fingerprintSource(
  projectKeyVersion: number,
  environmentId: Id<"environment">,
  folderId: Id<"folder"> | null | undefined,
  secrets: readonly Doc<"secret">[],
): Promise<string> {
  return await hashKey(
    JSON.stringify([
      projectKeyVersion,
      environmentId,
      folderId ?? null,
      secrets.map((secret) => [secret.key, secret._id, secret.encryptedValue]),
    ]),
  );
}

/** Pre-approval checks shared by the source read and the approval itself. */
async function assertApprovable(
  ctx: Actor,
  request: AccessRequest,
  project: Doc<"project">,
  now: number,
): Promise<User> {
  const status = effectiveStatus(request, now);
  if (status === "expired" && request.status === "pending") {
    invalidState("This request expired before it was approved. Ask for a new request.", {
      requestClosed: true,
    });
  }
  if (status !== "pending")
    invalidOperation(`This request is already ${status}`, { requestClosed: true });
  if (project.isArchived) {
    createError({
      code: ErrorCode.PROJECT_INACCESSIBLE,
      message: "This project is archived",
      severity: ErrorSeverity.Medium,
    });
  }

  if (!(await getProjectPlanState(ctx, project, now))?.limits.canShare) {
    createError({
      code: ErrorCode.PRO_PLAN_REQUIRED,
      message: "Pro plan required to approve access requests",
      severity: ErrorSeverity.Medium,
    });
  }

  const requester = await findUser(ctx, request.requesterId);
  if (!requester?.publicKey) {
    invalidState("The requester no longer has encryption keys. Deny this request.");
  }
  if (!requester.emailVerified) {
    invalidState("The requester hasn't verified their email address. Deny this request.");
  }
  if ((await fingerprintPublicKey(requester.publicKey)) !== request.recipientKeyFingerprint) {
    invalidState(
      "The requester's encryption key changed after the request. Deny it and ask for a new request.",
    );
  }
  return requester;
}

function appendEvent(
  request: AccessRequest,
  type: AccessRequest["events"][number]["type"],
  actorId: string,
  at: number,
): AccessRequest["events"] {
  return [...request.events, { type, actorId, at }];
}

async function invalidate(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  request: AccessRequest,
  reason: AccessRequestEndReason,
  now: number,
): Promise<void> {
  await deleteGrants(ctx, request._id);
  await ctx.db.patch(request._id, {
    status: "invalidated",
    endReason: reason,
    events: appendEvent(request, "invalidated", SYSTEM_ACTOR, now),
    updatedAt: now,
  });
  log.info("Access grant invalidated", { requestId: request._id, reason });
}

const effectiveStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("denied"),
  v.literal("revoked"),
  v.literal("cancelled"),
  v.literal("invalidated"),
  v.literal("expired"),
);

const summaryFields = {
  id: v.id("accessRequest"),
  projectId: v.id("project"),
  environment: v.string(),
  folder: v.union(v.string(), v.null()),
  // Null while the names of a `secrets` request aren't resolved, which its approval does.
  environmentId: v.union(v.id("environment"), v.null()),
  folderId: v.union(v.id("folder"), v.null()),
  keys: v.array(v.string()),
  kind: v.union(v.literal("secrets"), v.literal("protected_read")),
  allKeys: v.boolean(),
  approvedBy: v.union(v.string(), v.null()),
  via: v.union(v.literal("approval"), v.literal("break_glass"), v.null()),
  reason: v.union(v.string(), v.null()),
  status: effectiveStatusValidator,
  endReason: v.union(accessRequestEndReasonValidator, v.null()),
  requestedDurationMs: v.number(),
  recipientKeyFingerprint: v.string(),
  createdAt: v.number(),
  pendingUntil: v.number(),
  expiresAt: v.union(v.number(), v.null()),
  fetchCount: v.number(),
  lastFetchedAt: v.union(v.number(), v.null()),
};

const requesterSummaryValidator = v.object(summaryFields);

const ownerSummaryValidator = v.object({
  ...summaryFields,
  projectName: v.string(),
  requester: v.object({
    id: v.string(),
    email: v.union(v.string(), v.null()),
    emailVerified: v.boolean(),
    name: v.union(v.string(), v.null()),
  }),
});

/** Metadata only: never the grant, its wrapped key, or any secret ciphertext. */
function toSummary(request: AccessRequest, now: number) {
  return {
    id: request._id,
    projectId: request.projectId,
    environment: request.environmentName,
    folder: request.folderName ?? null,
    environmentId: request.environmentId ?? null,
    folderId: request.folderId ?? null,
    keys: request.keys,
    kind: requestKind(request),
    allKeys: request.allKeys === true,
    approvedBy: request.approvedBy ?? null,
    via: request.via ?? null,
    reason: request.reason ?? null,
    status: effectiveStatus(request, now),
    endReason: request.endReason ?? null,
    requestedDurationMs: request.requestedDurationMs,
    recipientKeyFingerprint: request.recipientKeyFingerprint,
    createdAt: request.createdAt,
    pendingUntil: request.pendingUntil,
    expiresAt: request.expiresAt ?? null,
    fetchCount: request.fetchCount,
    lastFetchedAt: request.lastFetchedAt ?? null,
  };
}

async function toOwnerSummary(
  request: AccessRequest,
  project: Doc<"project">,
  getUser: (userId: string) => Promise<User | null>,
  now: number,
) {
  const requester = await getUser(request.requesterId);
  return {
    ...toSummary(request, now),
    projectName: project.name,
    requester: {
      id: request.requesterId,
      email: requester?.email ?? null,
      emailVerified: requester?.emailVerified === true,
      name: requester?.name ?? null,
    },
  };
}

/** Newest first, at most the list limit, and stops before the returned JSON grows past budget. */
function withinListBudget<T>(rows: T[], createdAt: (row: T) => number): T[] {
  const sorted = [...rows].sort((a, b) => createdAt(b) - createdAt(a));
  const kept: T[] = [];
  let bytes = 0;
  for (const row of sorted.slice(0, ACCESS_REQUEST_LIST_LIMIT)) {
    bytes += JSON.stringify(row).length;
    if (bytes > ACCESS_REQUEST_LIST_BYTES) break;
    kept.push(row);
  }
  return kept;
}

async function listRequests(
  ctx: Pick<QueryCtx, "db">,
  scope: Scope,
  includeClosed: boolean,
  now: number,
): Promise<AccessRequest[]> {
  if (includeClosed) return await listRecent(ctx, scope, ACCESS_REQUEST_LIST_LIMIT);
  const [pending, approved] = await Promise.all([
    listOpen(ctx, scope, "pending", now, ACCESS_REQUEST_LIST_LIMIT),
    listOpen(ctx, scope, "approved", now, ACCESS_REQUEST_LIST_LIMIT),
  ]);
  return [...pending, ...approved];
}

export const create = protectedMutation({
  args: {
    projectId: v.string(),
    environment: v.string(),
    folder: v.optional(v.string()),
    keys: v.array(v.string()),
    allKeys: v.optional(v.boolean()),
    durationMs: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  returns: requesterSummaryValidator,
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      projectId: string;
      environment: string;
      folder?: string;
      keys: string[];
      allKeys?: boolean;
      durationMs?: number;
      reason?: string;
    },
  ) => {
    const environmentError = validateLocationName(args.environment, "Environment");
    if (environmentError) invalidArguments(environmentError);
    if (args.folder !== undefined) {
      const folderError = validateLocationName(args.folder, "Folder");
      if (folderError) invalidArguments(folderError);
    }
    const allKeys = args.allKeys === true;
    const selectionError = validateRequestSelection(args.keys, allKeys);
    if (selectionError) invalidArguments(selectionError);
    const durationMs = args.durationMs ?? DEFAULT_GRANT_DURATION_MS;
    if (!isValidGrantDuration(durationMs)) {
      invalidArguments(
        `Duration must be between ${MIN_GRANT_DURATION_MS / 60_000} minutes and ${MAX_GRANT_DURATION_MS / 3_600_000} hours`,
      );
    }
    const reason = args.reason?.trim() || undefined;
    if (reason !== undefined) {
      const reasonError = validateRequestReason(reason);
      if (reasonError) invalidArguments(reasonError);
    }

    await checkRateLimit(ctx, "write");

    const requester = await loadUser(ctx, ctx.userId);
    if (!requester.emailVerified) {
      createError({
        code: ErrorCode.INSUFFICIENT_PERMISSION,
        message: "Verify your email address before requesting access",
        severity: ErrorSeverity.Low,
      });
    }
    if (!requester.publicKey) {
      invalidState("Set up your encryption keys before requesting access. Run `relic` first.", {
        noKeys: true,
      });
    }

    const projectId = ctx.db.normalizeId("project", args.projectId);
    const project = projectId ? await ctx.db.get(projectId) : null;
    if (!project || project.isArchived) projectUnavailable();

    const now = Date.now();
    const environmentName = args.environment.trim();
    const folderName = args.folder?.trim();
    const keys = allKeys ? [] : [...args.keys].sort();

    const isMember =
      project.ownerId === ctx.userId ||
      (await findActiveShare(ctx, project._id, ctx.userId)) !== null;
    let kind: "secrets" | "protected_read" = "secrets";
    let resolvedEnvironmentId: Id<"environment"> | undefined;
    let resolvedFolderId: Id<"folder"> | undefined;

    if (isMember) {
      const location = await resolveMemberLocation(ctx, project, environmentName, folderName);
      if (!location) {
        createError({
          code: ErrorCode.ENVIRONMENT_NOT_FOUND,
          message: "Environment or folder not found",
          severity: ErrorSeverity.Low,
        });
      }
      if (!isEnvironmentProtected(location.environment)) {
        invalidOperation(
          project.ownerId === ctx.userId
            ? "You own this project"
            : "You already have access to this project",
        );
      }
      kind = "protected_read";
      resolvedEnvironmentId = location.environment._id;
      resolvedFolderId = location.folder?._id;
    } else {
      if (allKeys) invalidArguments("Select at least one key");
      const owner = await findUser(ctx, project.ownerId);
      const plan = await getProjectPlanState(ctx, project, now);
      if (!owner?.publicKey || !plan?.limits.canShare) projectUnavailable();
    }

    const today = await ctx.db
      .query("accessRequest")
      .withIndex("by_requester", (q) =>
        q.eq("requesterId", ctx.userId).gt("_creationTime", now - DAY_MS),
      )
      .take(MAX_REQUESTS_PER_REQUESTER_PER_DAY);
    if (today.length >= MAX_REQUESTS_PER_REQUESTER_PER_DAY) {
      createError({
        code: ErrorCode.RATE_LIMIT_EXCEEDED,
        message: `You can file at most ${MAX_REQUESTS_PER_REQUESTER_PER_DAY} access requests per day`,
        severity: ErrorSeverity.Low,
      });
    }

    const pending = await listOpen(
      ctx,
      { kind: "requester", id: ctx.userId },
      "pending",
      now,
      MAX_PENDING_REQUESTS_PER_REQUESTER,
    );
    if (pending.length >= MAX_PENDING_REQUESTS_PER_REQUESTER) {
      invalidOperation(
        `You can have at most ${MAX_PENDING_REQUESTS_PER_REQUESTER} pending access requests`,
      );
    }
    const duplicate = pending.find(
      (r) =>
        r.projectId === project._id &&
        requestKind(r) === kind &&
        (r.allKeys === true) === allKeys &&
        r.environmentName.toLowerCase() === environmentName.toLowerCase() &&
        (r.folderName ?? "").toLowerCase() === (folderName ?? "").toLowerCase() &&
        r.keys.join("\n") === keys.join("\n"),
    );
    if (duplicate) {
      createError({
        code: ErrorCode.RESOURCE_ALREADY_EXISTS,
        message: `An identical request is already pending (${duplicate._id})`,
        severity: ErrorSeverity.Low,
        metadata: { requestId: duplicate._id },
      });
    }

    const projectPending = await listOpen(
      ctx,
      { kind: "project", id: project._id },
      "pending",
      now,
      MAX_PENDING_REQUESTS_PER_PROJECT,
    );
    if (projectPending.length >= MAX_PENDING_REQUESTS_PER_PROJECT) {
      invalidOperation("This project has too many pending access requests. Try again later.");
    }

    const pendingUntil = now + PENDING_REQUEST_TTL_MS;
    const id = await ctx.db.insert("accessRequest", {
      projectId: project._id,
      ownerId: project.ownerId,
      requesterId: ctx.userId,
      recipientKeyFingerprint: await fingerprintPublicKey(requester.publicKey),
      environmentName,
      folderName,
      keys,
      kind,
      allKeys,
      environmentId: resolvedEnvironmentId,
      folderId: resolvedFolderId,
      reason,
      requestedDurationMs: durationMs,
      status: "pending",
      pendingUntil,
      openUntil: pendingUntil,
      events: [{ type: "requested", actorId: ctx.userId, at: now }],
      fetchCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    log.info("Access request created", {
      requestId: id,
      projectId: project._id,
      keyCount: keys.length,
      kind,
    });
    const request = (await ctx.db.get(id))!;
    await notifyReviewers(ctx, project, request, requester);
    return toSummary(request, now);
  },
});

export const createOverride = protectedMutation({
  args: {
    projectId: v.string(),
    environment: v.string(),
    folder: v.optional(v.string()),
    keys: v.array(v.string()),
    allKeys: v.optional(v.boolean()),
    durationMs: v.optional(v.number()),
    reason: v.string(),
    // The location that was confirmed, from a client that was given IDs.
    environmentId: v.optional(v.id("environment")),
    folderId: v.optional(v.id("folder")),
  },
  returns: requesterSummaryValidator,
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      projectId: string;
      environment: string;
      folder?: string;
      keys: string[];
      allKeys?: boolean;
      durationMs?: number;
      reason: string;
      environmentId?: Id<"environment">;
      folderId?: Id<"folder">;
    },
  ) => {
    const environmentError = validateLocationName(args.environment, "Environment");
    if (environmentError) invalidArguments(environmentError);
    if (args.folder !== undefined) {
      const folderError = validateLocationName(args.folder, "Folder");
      if (folderError) invalidArguments(folderError);
    }
    const allKeys = args.allKeys === true;
    const selectionError = validateRequestSelection(args.keys, allKeys);
    if (selectionError) invalidArguments(selectionError);
    const reasonError = validateOverrideReason(args.reason);
    if (reasonError) invalidArguments(reasonError);
    const durationMs = args.durationMs ?? DEFAULT_BREAK_GLASS_DURATION_MS;
    if (!isValidBreakGlassDuration(durationMs)) {
      invalidArguments(
        `Break-glass duration must be between ${MIN_GRANT_DURATION_MS / 60_000} minutes and ${MAX_BREAK_GLASS_DURATION_MS / 3_600_000} hours`,
      );
    }

    await checkRateLimit(ctx, "write");

    const requester = await loadUser(ctx, ctx.userId);
    if (!requester.emailVerified) {
      createError({
        code: ErrorCode.INSUFFICIENT_PERMISSION,
        message: "Verify your email address before overriding a protected environment",
        severity: ErrorSeverity.Low,
      });
    }
    if (!requester.publicKey) {
      invalidState(
        "Set up your encryption keys before overriding a protected environment. Run `relic` first.",
        { noKeys: true },
      );
    }

    const projectId = ctx.db.normalizeId("project", args.projectId);
    const project = projectId ? await ctx.db.get(projectId) : null;
    if (!project || project.isArchived) projectUnavailable();
    if (!(await isActiveMember(ctx, project, ctx.userId))) {
      permissionError(
        "override a protected environment; only project members can",
        ErrorSeverity.Medium,
      );
    }

    const environmentName = args.environment.trim();
    const folderName = args.folder?.trim();
    const location = await resolveMemberLocation(ctx, project, environmentName, folderName);
    if (!location) {
      createError({
        code: ErrorCode.ENVIRONMENT_NOT_FOUND,
        message: "Environment or folder not found",
        severity: ErrorSeverity.Low,
      });
    }
    // The names can point at another location by the time that a person has confirmed.
    if (
      (args.environmentId !== undefined && location.environment._id !== args.environmentId) ||
      (args.folderId !== undefined && location.folder?._id !== args.folderId)
    ) {
      changedDuringReview("The environment or folder changed during review. Try again.");
    }
    if (!isEnvironmentProtected(location.environment)) {
      invalidOperation("This environment is not protected");
    }

    const now = Date.now();
    const expiresAt = now + durationMs;
    const keys = allKeys ? [] : [...args.keys].sort();
    const reason = args.reason.trim();
    const id = await ctx.db.insert("accessRequest", {
      projectId: project._id,
      ownerId: project.ownerId,
      requesterId: ctx.userId,
      recipientKeyFingerprint: await fingerprintPublicKey(requester.publicKey),
      environmentName: location.environment.name,
      folderName: location.folder?.name,
      keys,
      kind: "protected_read",
      allKeys,
      environmentId: location.environment._id,
      folderId: location.folder?._id,
      approvedBy: ctx.userId,
      via: "break_glass",
      reason,
      requestedDurationMs: durationMs,
      status: "approved",
      pendingUntil: now,
      expiresAt,
      openUntil: expiresAt,
      events: [
        { type: "requested", actorId: ctx.userId, at: now },
        { type: "break_glass", actorId: ctx.userId, at: now },
      ],
      fetchCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    const request = (await ctx.db.get(id))!;

    await auditGrant(
      ctx,
      project,
      "access.override_created",
      request,
      ctx.userId,
      location.environment.name,
      location.environment._id,
      {
        isProtected: true,
        reason,
        folderId: location.folder?._id,
        folderName: location.folder?.name,
      },
    );

    const owners = projectOwnerIds(project);
    for (const ownerId of owners) {
      const owner = await findUser(ctx, ownerId);
      if (!owner?.email) continue;
      await ctx.scheduler.runAfter(0, internal.emails._send, {
        userId: ownerId,
        to: owner.email,
        data: {
          kind: EmailKind.ProtectedEnvironmentOverride,
          userName: owner.name || "there",
          projectId: project._id,
          projectName: project.name,
          environmentName: location.environment.name,
          folderName: location.folder?.name,
          requesterName: requester.name || requester.email || ctx.userId,
          requesterEmail: requester.email || "",
          reason,
          expiresAt,
        },
      });
    }

    log.info("Protected environment override created", {
      requestId: id,
      projectId: project._id,
      environment: location.environment.name,
      keyCount: keys.length,
      notifiedOwners: owners.length,
    });
    return toSummary(request, now);
  },
});

export const listMine = protectedQuery({
  args: { includeClosed: v.optional(v.boolean()) },
  returns: v.array(requesterSummaryValidator),
  handler: async (ctx: ProtectedQueryCtx, args: { includeClosed?: boolean }) => {
    const now = Date.now();
    const requests = await listRequests(
      ctx,
      { kind: "requester", id: ctx.userId },
      !!args.includeClosed,
      now,
    );
    return withinListBudget(
      requests.map((request) => toSummary(request, now)),
      (summary) => summary.createdAt,
    );
  },
});

export const listForOwner = protectedQuery({
  args: { projectId: v.optional(v.string()), includeClosed: v.optional(v.boolean()) },
  returns: v.array(ownerSummaryValidator),
  handler: async (
    ctx: ProtectedQueryCtx,
    args: { projectId?: string; includeClosed?: boolean },
  ) => {
    const now = Date.now();
    const sharedProjects = new Set<Id<"project">>();
    const shared = await listActiveSharesByUser(ctx, ctx.userId);
    for (const share of shared) sharedProjects.add(share.projectId);

    let requests: AccessRequest[];
    let scopedProjectId: Id<"project"> | undefined;
    if (args.projectId !== undefined) {
      const projectId = ctx.db.normalizeId("project", args.projectId);
      const project = projectId ? await ctx.db.get(projectId) : null;
      if (!project || (project.ownerId !== ctx.userId && !sharedProjects.has(project._id))) {
        projectUnavailable();
      }
      scopedProjectId = project._id;
      requests = await listRequests(
        ctx,
        { kind: "project", id: project._id },
        !!args.includeClosed,
        now,
      );
      if (project.ownerId !== ctx.userId) {
        requests = requests.filter(
          (request) =>
            requestKind(request) === "protected_read" && request.requesterId !== ctx.userId,
        );
      }
    } else {
      requests = await listRequests(
        ctx,
        { kind: "owner", id: ctx.userId },
        !!args.includeClosed,
        now,
      );
      const sharedIds = [...sharedProjects].slice(0, 20);
      for (const projectId of sharedIds) {
        const open = await listRequests(
          ctx,
          { kind: "project", id: projectId },
          !!args.includeClosed,
          now,
        );
        requests.push(
          ...open.filter(
            (request) =>
              requestKind(request) === "protected_read" && request.requesterId !== ctx.userId,
          ),
        );
      }
    }

    const projects = new Map<Id<"project">, Promise<Doc<"project"> | null>>();
    const getProject = (id: Id<"project">) => {
      if (!projects.has(id)) projects.set(id, ctx.db.get(id));
      return projects.get(id)!;
    };
    const getUser = userLookup(ctx);
    const rows = await Promise.all(
      withinListBudget(requests, (request) => request.createdAt).map(async (request) => {
        const project = await getProject(request.projectId);
        if (!project) return null;
        const isOwner = project.ownerId === ctx.userId;
        if (
          !isOwner &&
          !(sharedProjects.has(project._id) && requestKind(request) === "protected_read")
        ) {
          return null;
        }
        if (scopedProjectId !== undefined && project._id !== scopedProjectId) return null;
        if (project.isArchived && args.projectId === undefined) return null;
        return await toOwnerSummary(request, project, getUser, now);
      }),
    );
    return withinListBudget(
      rows.filter((row) => row !== null),
      (row) => row.createdAt,
    );
  },
});

const canonicalSourceFields = {
  environmentId: v.union(v.id("environment"), v.null()),
  environmentName: v.union(v.string(), v.null()),
  folderId: v.union(v.id("folder"), v.null()),
  folderName: v.union(v.string(), v.null()),
};

export const getForReview = protectedQuery({
  args: { requestId: v.string() },
  returns: v.object({
    request: ownerSummaryValidator,
    requesterPublicKey: v.union(v.string(), v.null()),
    requesterKeyMatches: v.boolean(),
    projectKeyVersion: v.number(),
    ownerCanApprove: v.boolean(),
    source: v.object({
      ready: v.boolean(),
      problem: v.union(v.string(), v.null()),
      missingKeys: v.array(v.string()),
      ...canonicalSourceFields,
    }),
  }),
  handler: async (ctx: ProtectedQueryCtx, args: { requestId: string }) => {
    const { request, project } = await loadRequestAsReviewer(
      ctx,
      args.requestId,
      "review this request",
    );
    const now = Date.now();
    const getUser = userLookup(ctx);
    const requester = await getUser(request.requesterId);
    const requesterPublicKey = requester?.publicKey ?? null;
    const plan = await getProjectPlanState(ctx, project, now);
    const source = await resolveRequestedSource(ctx, project, request);
    const protectedRead = requestKind(request) === "protected_read";
    const requesterIsMember =
      request.requesterId === project.ownerId ||
      (await findActiveShare(ctx, project._id, request.requesterId)) !== null;

    return {
      request: await toOwnerSummary(request, project, getUser, now),
      requesterPublicKey,
      requesterKeyMatches:
        requesterPublicKey !== null &&
        (await fingerprintPublicKey(requesterPublicKey)) === request.recipientKeyFingerprint,
      projectKeyVersion: project.keyVersion,
      ownerCanApprove: protectedRead
        ? !project.isArchived && requesterIsMember
        : plan?.limits.canShare === true && !project.isArchived,
      source: {
        ready: source.ok,
        problem: source.ok ? null : source.problem,
        missingKeys: source.ok ? [] : source.missingKeys,
        environmentId: source.environment?._id ?? null,
        environmentName: source.environment?.name ?? null,
        folderId: source.folder?._id ?? null,
        folderName: source.folder?.name ?? null,
      },
    };
  },
});

/**
 * The owner's own wrapped project key plus ciphertext for exactly the requested names, so the
 * owner can decrypt and re-encrypt them for the requester locally. Never for anyone else.
 */
export const getApprovalSource = protectedMutation({
  args: { requestId: v.string() },
  returns: v.object({
    requestId: v.id("accessRequest"),
    projectId: v.id("project"),
    requesterId: v.string(),
    recipientKeyFingerprint: v.string(),
    environmentId: v.id("environment"),
    environmentName: v.string(),
    folderId: v.union(v.id("folder"), v.null()),
    folderName: v.union(v.string(), v.null()),
    projectKeyVersion: v.number(),
    sourceFingerprint: v.string(),
    encryptedProjectKey: v.string(),
    secrets: v.array(v.object({ key: v.string(), encryptedValue: v.string() })),
  }),
  handler: async (ctx: ProtectedMutationCtx, args: { requestId: string }) => {
    const { request, project } = await loadRequestAsReviewer(
      ctx,
      args.requestId,
      "approve this request",
    );
    if (requestKind(request) === "protected_read") {
      invalidOperation(
        "Protected environment grants don't need a sealed snapshot; approve them directly.",
      );
    }
    await checkRateLimit(ctx, "read");
    await assertApprovable(ctx, request, project, Date.now());

    const source = await resolveRequestedSource(ctx, project, request);
    if (!source.ok) invalidState(`${source.problem}. Deny this request or fix the source first.`);

    return {
      requestId: request._id,
      projectId: project._id,
      requesterId: request.requesterId,
      recipientKeyFingerprint: request.recipientKeyFingerprint,
      environmentId: source.environment._id,
      environmentName: source.environment.name,
      folderId: source.folder?._id ?? null,
      folderName: source.folder?.name ?? null,
      projectKeyVersion: project.keyVersion,
      sourceFingerprint: await fingerprintSource(
        project.keyVersion,
        source.environment._id,
        source.folder?._id,
        source.secrets,
      ),
      encryptedProjectKey: project.encryptedProjectKey,
      secrets: source.secrets.map((secret) => ({
        key: secret.key,
        encryptedValue: secret.encryptedValue,
      })),
    };
  },
});

export const approve = protectedMutation({
  args: {
    requestId: v.string(),
    environmentId: v.id("environment"),
    folderId: v.optional(v.id("folder")),
    projectKeyVersion: v.number(),
    sourceFingerprint: v.string(),
    recipientKeyFingerprint: v.string(),
    expiresAt: v.number(),
    wrappedKey: v.string(),
    payload: v.string(),
  },
  returns: v.object({ expiresAt: v.number() }),
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      requestId: string;
      environmentId: Id<"environment">;
      folderId?: Id<"folder">;
      projectKeyVersion: number;
      sourceFingerprint: string;
      recipientKeyFingerprint: string;
      expiresAt: number;
      wrappedKey: string;
      payload: string;
    },
  ) => {
    if (!RSA_WRAPPED_AES_KEY.test(args.wrappedKey)) invalidArguments("Invalid wrapped key");
    if (
      args.payload.length < MIN_PAYLOAD_LENGTH ||
      args.payload.length > MAX_GRANT_PAYLOAD_LENGTH ||
      args.payload.length % 4 !== 0 ||
      !BASE64.test(args.payload)
    ) {
      invalidArguments("Invalid or oversized grant payload");
    }
    if (
      !isKeyFingerprint(args.sourceFingerprint) ||
      !isKeyFingerprint(args.recipientKeyFingerprint)
    ) {
      invalidArguments("Invalid fingerprint");
    }

    const { request, project } = await loadRequestAsReviewer(
      ctx,
      args.requestId,
      "approve this request",
    );
    if (requestKind(request) === "protected_read") {
      invalidOperation("This is a protected environment request; approve it directly instead.");
    }
    await checkRateLimit(ctx, "write");

    const now = Date.now();
    const remainingMs = args.expiresAt - now;
    if (
      !Number.isSafeInteger(args.expiresAt) ||
      remainingMs < MIN_GRANT_DURATION_MS - GRANT_EXPIRY_SKEW_MS ||
      remainingMs > MAX_GRANT_DURATION_MS + GRANT_EXPIRY_SKEW_MS
    ) {
      invalidArguments(
        `Grants must expire between ${MIN_GRANT_DURATION_MS / 60_000} minutes and ${MAX_GRANT_DURATION_MS / 3_600_000} hours from now`,
      );
    }

    await assertApprovable(ctx, request, project, now);
    if (args.recipientKeyFingerprint !== request.recipientKeyFingerprint) {
      invalidState("This approval was prepared for a different recipient key");
    }
    if (args.projectKeyVersion !== project.keyVersion) {
      changedDuringReview("The project key changed during review. Run approve again.");
    }

    const source = await resolveRequestedSource(ctx, project, request);
    if (!source.ok) invalidState(`${source.problem}. Deny this request or fix the source first.`);
    const folderId = source.folder?._id;
    const fingerprint = await fingerprintSource(
      project.keyVersion,
      source.environment._id,
      folderId,
      source.secrets,
    );
    if (
      source.environment._id !== args.environmentId ||
      folderId !== args.folderId ||
      fingerprint !== args.sourceFingerprint
    ) {
      changedDuringReview("The selected secrets changed during review. Run approve again.");
    }

    const expiresAt = Math.min(args.expiresAt, now + MAX_GRANT_DURATION_MS);
    await deleteGrants(ctx, request._id);
    await ctx.db.insert("accessGrant", {
      requestId: request._id,
      wrappedKey: args.wrappedKey,
      payload: args.payload,
      expiresAt,
    });
    await ctx.db.patch(request._id, {
      status: "approved",
      environmentId: source.environment._id,
      folderId,
      projectKeyVersion: project.keyVersion,
      sourceFingerprint: fingerprint,
      expiresAt,
      openUntil: expiresAt,
      approvedBy: ctx.userId,
      via: "approval",
      events: appendEvent(request, "approved", ctx.userId, now),
      updatedAt: now,
    });
    await auditGrant(
      ctx,
      project,
      "access.grant_approved",
      (await ctx.db.get(request._id))!,
      ctx.userId,
      source.environment.name,
      source.environment._id,
      { folderId, folderName: source.folder?.name, grantExpiresAt: expiresAt },
    );

    await notifyRequester(ctx, project, request, "approved", expiresAt);

    log.info("Access request approved", {
      requestId: request._id,
      projectId: project._id,
      keyCount: request.keys.length,
      durationMs: expiresAt - now,
    });
    return { expiresAt };
  },
});

/** Approves a protected-environment read; any other active project member can approve it. */
export const approveProtectedRead = protectedMutation({
  args: {
    requestId: v.string(),
    expiresAt: v.number(),
    // The location that the approver reviewed. Older CLIs send neither.
    environmentId: v.optional(v.id("environment")),
    folderId: v.optional(v.id("folder")),
  },
  returns: v.object({ expiresAt: v.number() }),
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      requestId: string;
      expiresAt: number;
      environmentId?: Id<"environment">;
      folderId?: Id<"folder">;
    },
  ) => {
    const { request, project } = await loadRequestAsReviewer(
      ctx,
      args.requestId,
      "approve this request",
    );
    if (requestKind(request) !== "protected_read") {
      invalidOperation("This request is for a sealed secret grant; use approve instead");
    }
    await checkRateLimit(ctx, "write");

    const now = Date.now();
    const remainingMs = args.expiresAt - now;
    if (
      !Number.isSafeInteger(args.expiresAt) ||
      remainingMs < MIN_GRANT_DURATION_MS - GRANT_EXPIRY_SKEW_MS ||
      remainingMs > MAX_GRANT_DURATION_MS + GRANT_EXPIRY_SKEW_MS
    ) {
      invalidArguments(
        `Grants must expire between ${MIN_GRANT_DURATION_MS / 60_000} minutes and ${MAX_GRANT_DURATION_MS / 3_600_000} hours from now`,
      );
    }

    const status = effectiveStatus(request, now);
    if (status === "expired" && request.status === "pending") {
      invalidState("This request expired before it was approved. Ask for a new request.", {
        requestClosed: true,
      });
    }
    if (status !== "pending")
      invalidOperation(`This request is already ${status}`, { requestClosed: true });
    if (project.isArchived) {
      createError({
        code: ErrorCode.PROJECT_INACCESSIBLE,
        message: "This project is archived",
        severity: ErrorSeverity.Medium,
      });
    }
    if (
      request.requesterId !== project.ownerId &&
      !(await findActiveShare(ctx, project._id, request.requesterId))
    ) {
      invalidState("The requester no longer has access to this project. Deny this request.");
    }

    const source = await resolveRequestedSource(ctx, project, request);
    if (!source.ok) invalidState(`${source.problem}. Deny this request or fix the source first.`);
    // A request holds names, and a rename during the review can point them at another location.
    if (
      (args.environmentId !== undefined || args.folderId !== undefined) &&
      (source.environment._id !== args.environmentId || source.folder?._id !== args.folderId)
    ) {
      changedDuringReview("The requested location changed during review. Run approve again.");
    }
    if (!isEnvironmentProtected(source.environment)) {
      invalidState("This environment is no longer protected. Deny this request instead.");
    }

    const expiresAt = Math.min(args.expiresAt, now + MAX_GRANT_DURATION_MS);
    await ctx.db.patch(request._id, {
      status: "approved",
      environmentId: source.environment._id,
      folderId: source.folder?._id,
      expiresAt,
      openUntil: expiresAt,
      approvedBy: ctx.userId,
      via: "approval",
      events: appendEvent(request, "approved", ctx.userId, now),
      updatedAt: now,
    });
    await auditGrant(
      ctx,
      project,
      "access.grant_approved",
      (await ctx.db.get(request._id))!,
      ctx.userId,
      source.environment.name,
      source.environment._id,
      {
        folderId: source.folder?._id,
        folderName: source.folder?.name,
        grantExpiresAt: expiresAt,
      },
    );

    await notifyRequester(ctx, project, request, "approved", expiresAt);

    log.info("Protected environment access approved", {
      requestId: request._id,
      projectId: project._id,
      keyCount: request.keys.length,
      durationMs: expiresAt - now,
    });
    return { expiresAt };
  },
});

export const deny = protectedMutation({
  args: { requestId: v.string() },
  returns: v.object({ status: v.literal("denied") }),
  handler: async (ctx: ProtectedMutationCtx, args: { requestId: string }) => {
    const { request, project } = await loadRequestAsReviewer(
      ctx,
      args.requestId,
      "deny this request",
    );
    await checkRateLimit(ctx, "write");
    if (request.status !== "pending")
      invalidOperation(`This request is already ${request.status}`, { requestClosed: true });

    const now = Date.now();
    await ctx.db.patch(request._id, {
      status: "denied",
      events: appendEvent(request, "denied", ctx.userId, now),
      updatedAt: now,
    });
    await auditGrant(
      ctx,
      project,
      "access.grant_revoked",
      (await ctx.db.get(request._id))!,
      ctx.userId,
      request.environmentName,
      request.environmentId,
      { reason: "denied" },
    );
    await notifyRequester(ctx, project, request, "denied");
    log.info("Access request denied", { requestId: request._id });
    return { status: "denied" as const };
  },
});

/**
 * The owner revokes a grant (or denies a pending request); the requester withdraws their own
 * request or gives up a grant. Either way the stored ciphertext is dropped immediately.
 */
export const revoke = protectedMutation({
  args: { requestId: v.string() },
  returns: v.object({
    status: v.union(v.literal("denied"), v.literal("revoked"), v.literal("cancelled")),
  }),
  handler: async (ctx: ProtectedMutationCtx, args: { requestId: string }) => {
    const request = await loadRequest(ctx, args.requestId);
    const isRequester = request.requesterId === ctx.userId;
    const project = await ctx.db.get(request.projectId);
    let isOwner = request.ownerId === ctx.userId && project?.ownerId === ctx.userId;
    if (!isRequester && !isOwner && project && requestKind(request) === "protected_read") {
      isOwner = (await findActiveShare(ctx, project._id, ctx.userId)) !== null;
    }
    if (!isRequester && !isOwner) requestNotFound();
    await checkRateLimit(ctx, "write");

    if (request.status !== "pending" && request.status !== "approved") {
      invalidOperation(`This request is already ${request.status}`, { requestClosed: true });
    }

    const now = Date.now();
    const status: "denied" | "revoked" | "cancelled" = isRequester
      ? "cancelled"
      : request.status === "pending"
        ? "denied"
        : "revoked";
    const endReasons = {
      cancelled: "withdrawn",
      revoked: "revoked_by_owner",
      denied: undefined,
    } as const;
    await deleteGrants(ctx, request._id);
    await ctx.db.patch(request._id, {
      status,
      endReason: endReasons[status],
      events: appendEvent(request, status, ctx.userId, now),
      updatedAt: now,
    });
    if (project) {
      await auditGrant(
        ctx,
        project,
        "access.grant_revoked",
        (await ctx.db.get(request._id))!,
        ctx.userId,
        request.environmentName,
        request.environmentId,
        { reason: status },
      );
      if (status !== "cancelled") await notifyRequester(ctx, project, request, status);
    }
    log.info("Access request closed", { requestId: request._id, status });
    return { status };
  },
});

const grantValidator = v.object({
  id: v.id("accessRequest"),
  projectId: v.id("project"),
  environmentId: v.id("environment"),
  folderId: v.union(v.id("folder"), v.null()),
  environment: v.string(),
  folder: v.union(v.string(), v.null()),
  keys: v.array(v.string()),
  requesterId: v.string(),
  approverId: v.string(),
  recipientKeyFingerprint: v.string(),
  projectKeyVersion: v.number(),
  expiresAt: v.number(),
  wrappedKey: v.string(),
  payload: v.string(),
});

const CLOSED_MESSAGES: Record<string, string> = {
  denied: "This request was denied",
  revoked: "This grant was revoked by the project owner",
  cancelled: "This request was withdrawn",
};

const INVALIDATED_MESSAGES: Record<AccessRequestEndReason, string> = {
  revoked_by_owner: "This grant was revoked by the project owner",
  withdrawn: "This request was withdrawn",
  recipient_key_changed: "Your encryption key changed after approval. Request access again.",
  project_key_rotated: "The project key was rotated after approval. Request access again.",
  source_changed: "The granted secrets changed after approval. Request access again.",
};

const grantFailureValidator = v.object({
  ...credentialFailureValidator.fields,
  requestClosed: v.optional(v.literal(true)),
});

function closed(message: string): CredentialFailure & { requestClosed: true } {
  return {
    ...credentialFailure(ErrorCode.INVALID_RESOURCE_STATE, message),
    requestClosed: true,
  };
}

/**
 * The only way to read a grant: the requester's own verified session, re-checked on every call
 * against expiry, revocation, project state, the owner's plan, the recipient key and the live
 * sources. Failures are returned rather than thrown so invalidations and cleanup commit.
 */
export const fetchGrant = protectedMutation({
  args: { requestId: v.string() },
  returns: v.union(v.object({ ok: v.literal(true), grant: grantValidator }), grantFailureValidator),
  handler: async (ctx: ProtectedMutationCtx, args: { requestId: string }) => {
    const request = await loadRequest(ctx, args.requestId);
    if (request.requesterId !== ctx.userId) requestNotFound();
    await checkRateLimit(ctx, "read");
    if (requestKind(request) === "protected_read") {
      return credentialFailure(
        ErrorCode.INVALID_OPERATION,
        "Protected environment grants are used directly by run, shell, push and history --reveal.",
      );
    }

    if (request.status === "invalidated") {
      return closed(INVALIDATED_MESSAGES[request.endReason ?? "source_changed"]);
    }
    if (request.status === "pending") {
      return credentialFailure(
        ErrorCode.INVALID_RESOURCE_STATE,
        "This request has not been approved yet",
      );
    }
    if (request.status !== "approved") {
      return closed(CLOSED_MESSAGES[request.status] ?? "This grant is not available");
    }

    const now = Date.now();
    const { expiresAt, environmentId, projectKeyVersion, sourceFingerprint } = request;
    const grant = await loadGrant(ctx, request._id);
    if (expiresAt === undefined || expiresAt <= now || !grant) {
      if (grant) await deleteGrants(ctx, request._id);
      return closed("This grant has expired. Request access again.");
    }
    if (!environmentId || projectKeyVersion === undefined || !sourceFingerprint) {
      await invalidate(ctx, request, "source_changed", now);
      return closed(INVALIDATED_MESSAGES.source_changed);
    }

    const project = await ctx.db.get(request.projectId);
    if (!project || project.isArchived || project.ownerId !== request.ownerId) {
      return credentialFailure(ErrorCode.PROJECT_INACCESSIBLE, "This project is not accessible");
    }
    const plan = await getProjectPlanState(ctx, project, now);
    const paid = plan !== null && (plan.isPro || plan.inGracePeriod);
    if (!paid || !(await isUnlockedByOwnerPlan(ctx, project))) {
      return credentialFailure(
        ErrorCode.PROJECT_INACCESSIBLE,
        "This project is not accessible on the owner's current plan",
      );
    }

    if (project.keyVersion !== projectKeyVersion) {
      await invalidate(ctx, request, "project_key_rotated", now);
      return closed(INVALIDATED_MESSAGES.project_key_rotated);
    }

    const requester = await findUser(ctx, ctx.userId);
    if (!requester?.emailVerified) {
      return credentialFailure(
        ErrorCode.INSUFFICIENT_PERMISSION,
        "Verify your email address to use this grant",
      );
    }
    if (
      !requester.publicKey ||
      (await fingerprintPublicKey(requester.publicKey)) !== request.recipientKeyFingerprint
    ) {
      await invalidate(ctx, request, "recipient_key_changed", now);
      return closed(INVALIDATED_MESSAGES.recipient_key_changed);
    }

    const environment = await ctx.db.get(environmentId);
    const folder = request.folderId ? await ctx.db.get(request.folderId) : null;
    const locationIntact =
      environment?.projectId === project._id &&
      (!request.folderId || folder?.environmentId === environmentId);
    const { secrets, missingKeys } = locationIntact
      ? await loadSelectedSecrets(ctx, environmentId, request.folderId, request.keys)
      : { secrets: [], missingKeys: request.keys };
    if (
      missingKeys.length > 0 ||
      (await fingerprintSource(projectKeyVersion, environmentId, request.folderId, secrets)) !==
        sourceFingerprint
    ) {
      await invalidate(ctx, request, "source_changed", now);
      return closed(INVALIDATED_MESSAGES.source_changed);
    }

    await ctx.db.patch(request._id, {
      fetchCount: request.fetchCount + 1,
      lastFetchedAt: now,
      updatedAt: now,
    });
    await insertActionLog(ctx, {
      projectId: project._id,
      projectName: project.name,
      userId: ctx.userId,
      action: "access.grant_used",
      environmentId,
      environmentName: request.environmentName,
      metadata: {
        accessRequestId: request._id,
        accessKind: "secrets",
        requesterId: request.requesterId,
        approverId: request.approvedBy ?? request.ownerId,
        accessVia: "approval",
        allKeys: false,
        keyCount: request.keys.length,
        grantExpiresAt: expiresAt,
        folderId: request.folderId,
        folderName: request.folderName,
      },
    });
    await recordServerUse(ctx, {
      project,
      environmentId,
      secrets,
      userId: ctx.userId,
      kind: "grant",
    });
    log.info("Access grant fetched", { requestId: request._id, keyCount: request.keys.length });

    return {
      ok: true as const,
      grant: {
        id: request._id,
        projectId: request.projectId,
        environmentId,
        folderId: request.folderId ?? null,
        environment: request.environmentName,
        folder: request.folderName ?? null,
        keys: request.keys,
        requesterId: request.requesterId,
        approverId: request.approvedBy ?? request.ownerId,
        recipientKeyFingerprint: request.recipientKeyFingerprint,
        projectKeyVersion,
        expiresAt,
        wrappedKey: grant.wrappedKey,
        payload: grant.payload,
      },
    };
  },
});

/**
 * Deletes requests with their grants, counting both against `limit` (a request's grant can push
 * the count one past it). A result below `limit` means nothing is left; otherwise call again.
 */
async function deleteRequestsWithGrants(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  requests: AccessRequest[],
  limit: number,
): Promise<number> {
  let deleted = 0;
  for (const request of requests) {
    if (deleted >= limit) return Math.max(deleted, limit);
    deleted += await deleteGrants(ctx, request._id);
    await ctx.db.delete(request._id);
    deleted++;
  }
  return deleted;
}

/** Deletes up to `limit` requests and grants for a project. For the project deletion cascade. */
export async function deleteAccessRequestsForProject(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  projectId: Id<"project">,
  limit = CASCADE_DEFAULT_LIMIT,
): Promise<number> {
  const requests = await ctx.db
    .query("accessRequest")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(limit);
  return await deleteRequestsWithGrants(ctx, requests, limit);
}

/** Deletes up to `limit` requests and grants an account filed. For the account deletion cascade. */
export async function deleteAccessRequestsForRequester(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  requesterId: string,
  limit = CASCADE_DEFAULT_LIMIT,
): Promise<number> {
  const requests = await ctx.db
    .query("accessRequest")
    .withIndex("by_requester", (q) => q.eq("requesterId", requesterId))
    .take(limit);
  return await deleteRequestsWithGrants(ctx, requests, limit);
}

/**
 * Deletes one small page of expired grant rows and reschedules while more remain. Deleted rows
 * leave the index, so historical requests are never read again. Safe for a cron.
 */
export const _purgeExpiredGrants = internalMutation({
  args: {},
  returns: v.object({ cleared: v.number(), done: v.boolean() }),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query("accessGrant")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
      .take(GRANT_PURGE_BATCH_SIZE);
    for (const grant of expired) await ctx.db.delete(grant._id);

    const done = expired.length < GRANT_PURGE_BATCH_SIZE;
    if (!done) await ctx.scheduler.runAfter(0, internal.accessRequest._purgeExpiredGrants, {});
    if (expired.length > 0) log.info("Expired access grants cleared", { cleared: expired.length });
    return { cleared: expired.length, done };
  },
});
