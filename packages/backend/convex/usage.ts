import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import {
  assertProjectAccess,
  assertProjectManager,
  assertProjectOwner,
  assertProjectWriteAccess,
  canEditProject,
  canManageProject,
  getProjectRole,
} from "./lib/access";
import { findUser, getProjectOrThrow, insertActionLog } from "./lib/data";
import { createError, ErrorCode, permissionError } from "./lib/errors";
import { createLogger } from "./lib/logger";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { findOrganization, findOrganizationMember, isOrganizationAdmin } from "./lib/organizations";
import { requestKind } from "./lib/protectedEnvironment";
import { checkRateLimit } from "./lib/rateLimit";
import { inferValueChangedAt } from "./lib/rotation";
import { loadKeyRotationTimestamps } from "./lib/rotationData";
import { ErrorSeverity, type ProtectedQueryCtx } from "./lib/types";
import {
  CONSUMER_RETENTION_DAYS,
  DAY_RETENTION_DAYS,
  deleteConsumer,
  deleteUsageForProject,
  findUsageSetting,
  fromDay,
  getRecording,
  PREVIEW_RETENTION_DAYS,
  recordUse,
  startRecording,
  stateOfConsumer,
  toDay,
  UNREAD_AFTER_DAYS,
  usageOwner,
} from "./lib/usage";
import {
  consumerInputValidator,
  consumerKindValidator,
  consumerStateValidator,
} from "./lib/usageSchema";
import { revokeAccount } from "./serviceAccount";

const log = createLogger("usage");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REPORTED_KEYS = 1024;
const PURGE_BATCH_SIZE = 500;
const MAX_SHOWN_GRANTS = 20;
const MAX_CONSUMERS_AT_ONCE = 50;

type Consumer = Doc<"consumer">;

function consumerNotFound(): never {
  createError({
    code: ErrorCode.REQUEST_NOT_FOUND,
    message: "App not found",
    severity: ErrorSeverity.Low,
  });
}

async function loadConsumer(
  ctx: Pick<QueryCtx, "db">,
  consumerId: string,
): Promise<{ consumer: Consumer; project: Doc<"project"> }> {
  const id = ctx.db.normalizeId("consumer", consumerId);
  const consumer = id ? await ctx.db.get(id) : null;
  if (!consumer) consumerNotFound();
  const project = await ctx.db.get(consumer.projectId);
  if (!project) consumerNotFound();
  return { consumer, project };
}

/** The places that one app runs in, such as a repository on two devices and in CI. */
async function loadConsumers(
  ctx: Pick<QueryCtx, "db">,
  consumerIds: string[],
): Promise<{ consumers: Consumer[]; project: Doc<"project"> }> {
  const ids = [...new Set(consumerIds)];
  const [first] = ids;
  if (first === undefined || ids.length > MAX_CONSUMERS_AT_ONCE) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: `Choose between 1 and ${MAX_CONSUMERS_AT_ONCE} places of an app`,
      severity: ErrorSeverity.Low,
    });
  }
  const { project } = await loadConsumer(ctx, first);
  const consumers: Consumer[] = [];
  for (const id of ids) {
    const { consumer } = await loadConsumer(ctx, id);
    if (consumer.projectId !== project._id) consumerNotFound();
    consumers.push(consumer);
  }
  return { consumers, project };
}

/** Whether this person may turn recording on or off for the whole workspace of the project. */
async function canChangeRecording(
  ctx: Pick<QueryCtx, "db" | "runQuery"> & { userId: string },
  project: Doc<"project">,
): Promise<boolean> {
  if (project.organizationId === undefined) return project.ownerId === ctx.userId;
  const member = await findOrganizationMember(ctx, project.organizationId, ctx.userId);
  return member !== null && isOrganizationAdmin(member.role);
}

const consumerViewFields = {
  id: v.id("consumer"),
  kind: consumerKindValidator,
  name: v.union(v.string(), v.null()),
  device: v.union(v.string(), v.null()),
  userEmail: v.union(v.string(), v.null()),
  serviceAccounts: v.array(
    v.object({ id: v.id("serviceAccount"), name: v.string(), isActive: v.boolean() }),
  ),
  state: consumerStateValidator,
  confirmed: v.boolean(),
  suggestedState: v.union(v.literal("active"), v.literal("quiet")),
  usedAfterRetirement: v.boolean(),
  confirmedAt: v.union(v.number(), v.null()),
  firstSeenAt: v.number(),
  lastSeenAt: v.number(),
};
const consumerViewValidator = v.object(consumerViewFields);

const isActiveAccount = (account: Doc<"serviceAccount">, now: number): boolean =>
  account.revokedAt === undefined && (account.expiresAt === undefined || account.expiresAt > now);

/** Loads names once for all consumers of a project. */
function createViewer(ctx: Pick<QueryCtx, "db" | "runQuery">, now: number) {
  const emails = new Map<string, Promise<string | null>>();
  const emailOf = (userId: string) => {
    const known = emails.get(userId);
    if (known) return known;
    const email = findUser(ctx, userId).then((user) => user?.email ?? null);
    emails.set(userId, email);
    return email;
  };
  return async (consumer: Consumer) => {
    const accounts = await Promise.all(consumer.serviceAccountIds.map((id) => ctx.db.get(id)));
    const serviceAccounts = accounts
      .filter((account) => account !== null)
      .map((account) => ({
        id: account._id,
        name: account.name,
        isActive: isActiveAccount(account, now),
      }));
    const apiKeyId = consumer.identity.startsWith("api_key:")
      ? ctx.db.normalizeId("apiKey", consumer.identity.slice("api_key:".length))
      : null;
    const apiKey = apiKeyId ? await ctx.db.get(apiKeyId) : null;
    return {
      id: consumer._id,
      kind: consumer.kind,
      name: consumer.name ?? serviceAccounts[0]?.name ?? apiKey?.name ?? null,
      device: consumer.device ?? null,
      userEmail: consumer.userId ? await emailOf(consumer.userId) : null,
      serviceAccounts,
      ...stateOfConsumer(consumer, now),
      confirmedAt: consumer.confirmedAt ?? null,
      firstSeenAt: consumer.firstSeenAt,
      lastSeenAt: consumer.lastSeenAt,
    };
  };
}

async function listConsumers(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
): Promise<Consumer[]> {
  return await ctx.db
    .query("consumer")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();
}

interface Use {
  consumerId: Id<"consumer">;
  lastDay: number;
}

async function loadUses(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"project">,
): Promise<Map<Id<"secret">, Use[]>> {
  const entries = await ctx.db
    .query("consumerKeys")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();
  const uses = new Map<Id<"secret">, Use[]>();
  for (const { consumerId, keys } of entries) {
    for (const { secretId, lastDay } of keys) {
      const list = uses.get(secretId) ?? [];
      list.push({ consumerId, lastDay });
      uses.set(secretId, list);
    }
  }
  return uses;
}

async function loadLocationNames(ctx: Pick<QueryCtx, "db">, projectId: Id<"project">) {
  const [environments, folders] = await Promise.all([
    ctx.db
      .query("environment")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect(),
    ctx.db
      .query("folder")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect(),
  ]);
  const environmentNames = new Map(environments.map((row) => [row._id, row.name]));
  const folderNames = new Map(folders.map((row) => [row._id, row.name]));
  return (secret: Doc<"secret">) => ({
    environment: environmentNames.get(secret.environmentId) ?? null,
    folder: secret.folderId ? (folderNames.get(secret.folderId) ?? null) : null,
  });
}

/**
 * Who read which keys of a project. Clients answer all questions from this one document: who uses a
 * key, what an app uses, which keys nobody read and which apps went quiet.
 */
export const getProjectUsage = protectedQuery({
  args: { projectId: v.id("project") },
  returns: v.object({
    projectName: v.string(),
    recording: v.object({
      enabled: v.boolean(),
      since: v.number(),
      canChange: v.boolean(),
      organizationName: v.union(v.string(), v.null()),
    }),
    canConfirm: v.boolean(),
    canRetire: v.boolean(),
    consumers: v.array(consumerViewValidator),
    keys: v.array(
      v.object({
        secretId: v.id("secret"),
        key: v.string(),
        environment: v.string(),
        folder: v.union(v.string(), v.null()),
        uses: v.array(v.object({ consumerId: v.id("consumer"), lastReadAt: v.number() })),
        unread: v.boolean(),
      }),
    ),
    unread: v.object({
      afterDays: v.number(),
      /** When the record is long enough to call a key unread. Null when recording is off. */
      readyAt: v.union(v.number(), v.null()),
    }),
    /** The latest read by a client that doesn't report the runs it serves from its local cache. */
    olderClientSeenAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx: ProtectedQueryCtx, args: { projectId: Id<"project"> }) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    const now = Date.now();

    const [role, recording, consumers, uses, locationOf, secrets] = await Promise.all([
      getProjectRole(ctx, project, ctx.userId),
      getRecording(ctx, project, now),
      listConsumers(ctx, project._id),
      loadUses(ctx, project._id),
      loadLocationNames(ctx, project._id),
      ctx.db
        .query("secret")
        .withIndex("by_project_deleted", (q) =>
          q.eq("projectId", project._id).eq("isDeleted", false),
        )
        .collect(),
    ]);
    const views = await Promise.all(consumers.map(createViewer(ctx, now)));
    // A platform keeps its copy, so the key is in use there however long ago it was pushed.
    const copies = new Set(
      views.filter((view) => view.kind === "platform" && view.state !== "retired").map((c) => c.id),
    );
    const cutoff = now - UNREAD_AFTER_DAYS * DAY_MS;
    const isReady = recording.enabled && recording.since <= cutoff;
    const isUnread = (secret: Doc<"secret">, by: Use[]) =>
      isReady &&
      secret.createdAt <= cutoff &&
      by.every((use) => use.lastDay < toDay(cutoff) && !copies.has(use.consumerId));

    const keys = secrets
      .flatMap((secret) => {
        const { environment, folder } = locationOf(secret);
        if (environment === null) return [];
        const by = uses.get(secret._id) ?? [];
        return {
          secretId: secret._id,
          key: secret.key,
          environment,
          folder,
          uses: [...by]
            .sort((a, b) => b.lastDay - a.lastDay)
            .map((use) => ({ consumerId: use.consumerId, lastReadAt: fromDay(use.lastDay) })),
          unread: isUnread(secret, by),
        };
      })
      .sort(
        (a, b) =>
          a.key.localeCompare(b.key) ||
          a.environment.localeCompare(b.environment) ||
          (a.folder ?? "").localeCompare(b.folder ?? ""),
      );
    const older = views.filter((view) => view.kind === "unidentified" && view.state !== "retired");

    return {
      projectName: project.name,
      recording: {
        ...recording,
        canChange: await canChangeRecording(ctx, project),
        organizationName:
          project.organizationId === undefined
            ? null
            : ((await findOrganization(ctx, project.organizationId))?.name ?? null),
      },
      canConfirm: canEditProject(role),
      canRetire: canManageProject(role),
      consumers: views.sort((a, b) => b.lastSeenAt - a.lastSeenAt),
      keys,
      unread: {
        afterDays: UNREAD_AFTER_DAYS,
        readyAt: recording.enabled ? recording.since + UNREAD_AFTER_DAYS * DAY_MS : null,
      },
      olderClientSeenAt: older.length ? Math.max(...older.map((view) => view.lastSeenAt)) : null,
    };
  },
});

/** The key names one app was given on each day of the last weeks, newest first. */
export const listConsumerDays = protectedQuery({
  args: { consumerId: v.string() },
  returns: v.array(
    v.object({ day: v.number(), environment: v.string(), keys: v.array(v.string()) }),
  ),
  handler: async (ctx, args) => {
    const { consumer, project } = await loadConsumer(ctx, args.consumerId);
    await assertProjectAccess(ctx, project);
    const rows = await ctx.db
      .query("consumerDay")
      .withIndex("by_consumer_day", (q) => q.eq("consumerId", consumer._id))
      .order("desc")
      .take(PURGE_BATCH_SIZE);
    const days = [];
    for (const row of rows) {
      const environment = await ctx.db.get(row.environmentId);
      if (!environment) continue;
      days.push({ day: fromDay(row.day), environment: environment.name, keys: row.keys });
    }
    return days;
  },
});

/** A run that the client served from its local cache. The server sees no export for it. */
export const recordCachedRead = protectedMutation({
  args: {
    projectId: v.id("project"),
    environmentId: v.id("environment"),
    folderId: v.optional(v.id("folder")),
    keys: v.array(v.string()),
    consumer: consumerInputValidator,
  },
  returns: v.object({ recorded: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    const environment = await ctx.db.get(args.environmentId);
    if (environment?.projectId !== project._id || args.keys.length > MAX_REPORTED_KEYS) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "Invalid environment or too many keys",
        severity: ErrorSeverity.Low,
      });
    }
    // Only the names that exist are stored, so a caller can't write free text here.
    const names = new Set(args.keys);
    const secrets = await ctx.db
      .query("secret")
      .withIndex("by_env_folder_key", (q) =>
        q.eq("environmentId", environment._id).eq("folderId", args.folderId),
      )
      .filter((q) => q.eq(q.field("isDeleted"), false))
      .collect();
    const recorded = await recordUse(ctx, {
      project,
      environmentId: environment._id,
      secrets: secrets.filter((secret) => names.has(secret.key)),
      credential: { type: "session", userId: ctx.userId },
      consumer: args.consumer,
    });
    return { recorded };
  },
});

/** A person's word on an app. `null` takes it back. Retiring has a flow of its own. */
export const confirmConsumerState = protectedMutation({
  args: {
    consumerIds: v.array(v.string()),
    state: v.union(v.literal("active"), v.literal("quiet"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const { consumers, project } = await loadConsumers(ctx, args.consumerIds);
    await assertProjectWriteAccess(ctx, project, { allowWithoutPlan: true });
    // Whoever may not retire an app may not take that back either.
    if (consumers.some((consumer) => consumer.confirmedState === "retired")) {
      await assertProjectManager(ctx, project, "bring back a retired app");
    }
    const now = Date.now();
    for (const consumer of consumers) {
      await ctx.db.patch(consumer._id, {
        confirmedState: args.state ?? undefined,
        confirmedAt: args.state ? now : undefined,
        confirmedBy: args.state ? ctx.userId : undefined,
      });
    }
    const view = await createViewer(ctx, now)(consumers[0]!);
    await insertActionLog(ctx, {
      action: "app.state_confirmed",
      projectId: project._id,
      projectName: project.name,
      userId: ctx.userId,
      metadata: { appName: view.name ?? undefined, appState: args.state ?? undefined },
    });
    return null;
  },
});

const otherConsumerValidator = v.object({
  ...consumerViewFields,
  lastReadAt: v.number(),
});

async function loadRetirePlan(
  ctx: Pick<QueryCtx, "db" | "runQuery"> & { userId: string },
  project: Doc<"project">,
  retiring: Consumer[],
) {
  const own = new Set(retiring.map((consumer) => consumer._id));
  const now = Date.now();
  const view = createViewer(ctx, now);
  const [selves, recording, consumers, uses, locationOf, keyRotations] = await Promise.all([
    Promise.all(retiring.map(view)),
    getRecording(ctx, project, now),
    listConsumers(ctx, project._id),
    loadUses(ctx, project._id),
    loadLocationNames(ctx, project._id),
    loadKeyRotationTimestamps(ctx, project._id),
  ]);
  const others = new Map(
    (await Promise.all(consumers.filter((other) => !own.has(other._id)).map(view))).map((other) => [
      other.id,
      other,
    ]),
  );
  const retiredAt = retiring.every((consumer) => consumer.confirmedState === "retired")
    ? Math.max(...retiring.map((consumer) => consumer.confirmedAt ?? 0))
    : null;

  const ownAccounts = new Map(
    selves.flatMap((self) => self.serviceAccounts).map((account) => [account.id, account]),
  );
  const serviceAccounts = [...ownAccounts.values()]
    .filter((account) => account.isActive)
    .map(({ id, name }) => ({
      id,
      name,
      alsoUsedBy: [...others.values()]
        .filter(
          (other) =>
            other.state !== "retired" && other.serviceAccounts.some((account) => account.id === id),
        )
        .map((other) => ({ ...other, lastReadAt: other.lastSeenAt })),
    }));

  const recent = toDay(now - UNREAD_AFTER_DAYS * DAY_MS);
  const keys = [];
  for (const [secretId, by] of uses) {
    if (!by.some((use) => own.has(use.consumerId))) continue;
    const secret = await ctx.db.get(secretId);
    if (!secret) continue;
    const { environment, folder } = locationOf(secret);
    if (environment === null) continue;
    const alsoUsedBy = by.flatMap((use) => {
      const other = others.get(use.consumerId);
      return other ? { ...other, lastReadAt: fromDay(use.lastDay) } : [];
    });
    const isRecent = (other: (typeof alsoUsedBy)[number]) =>
      toDay(other.lastReadAt) >= recent || (other.kind === "platform" && other.state !== "retired");
    const status: "open" | "rotated" | "deleted" = secret.isDeleted
      ? "deleted"
      : retiredAt !== null && inferValueChangedAt(secret, keyRotations) > retiredAt
        ? "rotated"
        : "open";
    keys.push({
      secretId,
      key: secret.key,
      environment,
      folder,
      /** Nothing else read it in the last 60 days. */
      onlyHere: !alsoUsedBy.some(isRecent),
      alsoUsedBy,
      status,
    });
  }

  const previews: Doc<"preview">[] = [];
  for (const { kind, userId, name } of retiring) {
    if (kind !== "preview" || !userId || !name) continue;
    const preview = await ctx.db
      .query("preview")
      .withIndex("by_project_owner_name", (q) =>
        q.eq("projectId", project._id).eq("ownerId", userId).eq("name", name),
      )
      .first();
    if (preview && preview.expiresAt > now) previews.push(preview);
  }

  const grants: Doc<"accessRequest">[] = [];
  const people = new Set(retiring.flatMap((consumer) => consumer.userId ?? []));
  for (const userId of people) {
    const open = await ctx.db
      .query("accessRequest")
      .withIndex("by_requester_open", (q) =>
        q.eq("requesterId", userId).eq("status", "approved").gt("openUntil", now),
      )
      .collect();
    grants.push(
      ...open.filter((grant) => grant.projectId === project._id && (grant.expiresAt ?? 0) > now),
    );
  }

  return {
    previewIds: previews.map((preview) => preview._id),
    plan: {
      consumers: selves,
      canRetire: canManageProject(await getProjectRole(ctx, project, ctx.userId)),
      retiredAt,
      serviceAccounts,
      previews: previews.map((preview) => preview.name),
      grants: grants.slice(0, MAX_SHOWN_GRANTS).map((grant) => ({
        id: grant._id,
        environment: grant.environmentName,
        kind: requestKind(grant),
        expiresAt: grant.expiresAt ?? now,
      })),
      keys: keys.sort(
        (a, b) =>
          Number(b.onlyHere) - Number(a.onlyHere) ||
          a.key.localeCompare(b.key) ||
          a.environment.localeCompare(b.environment),
      ),
      recordingEnabled: recording.enabled,
      recordingSince: recording.since,
      /** False while the record is too short to know every other user of a key. */
      isRecordComplete: recording.enabled && recording.since <= now - UNREAD_AFTER_DAYS * DAY_MS,
      olderClientSeenAt: consumers
        .filter((other) => other.kind === "unidentified" && !own.has(other._id))
        .filter((other) => other.confirmedState !== "retired")
        .reduce<number | null>((latest, c) => Math.max(latest ?? 0, c.lastSeenAt), null),
    },
  };
}

/** What retiring an app stops, what it can't stop, and the keys to rotate. Also shows the progress. */
export const getRetirePlan = protectedQuery({
  args: { consumerIds: v.array(v.string()) },
  returns: v.object({
    consumers: v.array(consumerViewValidator),
    canRetire: v.boolean(),
    retiredAt: v.union(v.number(), v.null()),
    serviceAccounts: v.array(
      v.object({
        id: v.id("serviceAccount"),
        name: v.string(),
        alsoUsedBy: v.array(otherConsumerValidator),
      }),
    ),
    previews: v.array(v.string()),
    grants: v.array(
      v.object({
        id: v.id("accessRequest"),
        environment: v.string(),
        kind: v.union(v.literal("secrets"), v.literal("protected_read")),
        expiresAt: v.number(),
      }),
    ),
    keys: v.array(
      v.object({
        secretId: v.id("secret"),
        key: v.string(),
        environment: v.string(),
        folder: v.union(v.string(), v.null()),
        onlyHere: v.boolean(),
        alsoUsedBy: v.array(otherConsumerValidator),
        status: v.union(v.literal("open"), v.literal("rotated"), v.literal("deleted")),
      }),
    ),
    recordingEnabled: v.boolean(),
    recordingSince: v.number(),
    isRecordComplete: v.boolean(),
    olderClientSeenAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx: ProtectedQueryCtx, args: { consumerIds: string[] }) => {
    const { consumers, project } = await loadConsumers(ctx, args.consumerIds);
    await assertProjectAccess(ctx, project);
    return (await loadRetirePlan(ctx, project, consumers)).plan;
  },
});

/**
 * Retires an app: revokes the chosen service accounts, deletes its preview and marks it. Keys stay
 * as they are, because only a person can replace them at their provider.
 */
export const retireConsumer = protectedMutation({
  args: {
    consumerIds: v.array(v.string()),
    serviceAccountIds: v.array(v.id("serviceAccount")),
    /** The person saw that another app signs in with one of these accounts. */
    allowShared: v.optional(v.boolean()),
  },
  returns: v.object({
    retiredAt: v.number(),
    revoked: v.array(v.string()),
    previewsDeleted: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const { consumers, project } = await loadConsumers(ctx, args.consumerIds);
    await assertProjectAccess(ctx, project);
    await assertProjectManager(ctx, project, "retire an app");
    const { plan, previewIds } = await loadRetirePlan(ctx, project, consumers);

    const chosen = new Set(args.serviceAccountIds);
    const accounts = plan.serviceAccounts.filter((account) => chosen.has(account.id));
    if (accounts.length !== chosen.size) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: "The service accounts of this app changed. Review it again.",
        severity: ErrorSeverity.Medium,
        metadata: { reviewChanged: true },
      });
    }
    const shared = accounts.find((account) => account.alsoUsedBy.length > 0);
    if (shared && args.allowShared !== true) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: `Another app also uses the service account "${shared.name}". Review it again.`,
        severity: ErrorSeverity.Medium,
        metadata: { reviewChanged: true },
      });
    }

    const revoked: string[] = [];
    for (const { id } of accounts) {
      const account = await ctx.db.get(id);
      if (!account || account.revokedAt !== undefined) continue;
      await revokeAccount(ctx, project, account);
      revoked.push(account.name);
    }
    for (const id of previewIds) await ctx.db.delete(id);

    // Retiring again keeps the date, and so the keys that were rotated since then. But an app that
    // came back has read the new values too.
    const now = Date.now();
    const dates: number[] = [];
    for (const [index, consumer] of consumers.entries()) {
      const isRetired = consumer.confirmedState === "retired";
      const keepsDate = isRetired && !plan.consumers[index]!.usedAfterRetirement;
      const confirmedAt = (keepsDate ? consumer.confirmedAt : undefined) ?? now;
      dates.push(confirmedAt);
      await ctx.db.patch(consumer._id, {
        confirmedState: "retired",
        confirmedAt,
        confirmedBy: ctx.userId,
      });
    }
    await insertActionLog(ctx, {
      action: "app.retired",
      projectId: project._id,
      projectName: project.name,
      userId: ctx.userId,
      metadata: {
        appName: plan.consumers[0]!.name ?? undefined,
        appState: "retired",
        revokedCount: revoked.length,
      },
    });
    log.info("App retired", { consumerIds: args.consumerIds, revoked: revoked.length });
    return { retiredAt: Math.max(...dates), revoked, previewsDeleted: plan.previews };
  },
});

/** Turns recording on or off for every project of the organization, or of the person. */
export const setUsageRecording = protectedMutation({
  args: {
    projectId: v.id("project"),
    enabled: v.boolean(),
    /** With `enabled: false`, also deletes what was recorded. */
    deleteRecords: v.optional(v.boolean()),
  },
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx, args) => {
    await checkRateLimit(ctx, "write");
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);
    if (!(await canChangeRecording(ctx, project))) {
      if (project.organizationId === undefined) {
        assertProjectOwner(ctx, project, "change usage recording");
      }
      permissionError("change usage recording for this organization", ErrorSeverity.Medium);
    }
    const deletes = !args.enabled && args.deleteRecords === true;
    const owner = usageOwner(project);
    const now = Date.now();
    const setting = await findUsageSetting(ctx, owner);
    const isEnabled = setting?.enabled ?? true;
    if (isEnabled !== args.enabled) {
      const next = {
        enabled: args.enabled,
        enabledAt: args.enabled ? now : (setting?.enabledAt ?? 0),
        updatedBy: ctx.userId,
        updatedAt: now,
      };
      if (setting) await ctx.db.patch(setting._id, next);
      else await ctx.db.insert("usageSetting", { owner, ...next });
    }
    if (deletes) {
      await ctx.scheduler.runAfter(0, internal.usage._deleteWorkspaceUsage, {
        ownerId: project.organizationId === undefined ? project.ownerId : undefined,
        organizationId: project.organizationId,
      });
    }
    if (isEnabled !== args.enabled || deletes) {
      await insertActionLog(ctx, {
        action: "usage.recording_changed",
        projectId: project._id,
        projectName: project.name,
        userId: ctx.userId,
        metadata: {
          usageRecording: args.enabled,
          usageDeleted: deletes ? true : undefined,
          organizationId: project.organizationId,
        },
      });
    }
    return { enabled: args.enabled };
  },
});

/** Deletes what the projects of an organization or a person recorded, one batch at a time. */
export const _deleteWorkspaceUsage = internalMutation({
  args: {
    ownerId: v.optional(v.string()),
    organizationId: v.optional(v.string()),
    after: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.organizationId === undefined && args.ownerId === undefined) return null;

    // One project for each run, in the order of their creation.
    const { organizationId, ownerId, after = 0 } = args;
    const projects = organizationId
      ? ctx.db
          .query("project")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", organizationId).gt("_creationTime", after),
          )
      : ctx.db
          .query("project")
          .withIndex("by_owner", (q) => q.eq("ownerId", ownerId!).gt("_creationTime", after));
    const project = await projects.first();
    if (!project) return null;
    const isPersonalRun = organizationId === undefined;
    const isInScope = !isPersonalRun || project.organizationId === undefined;
    const deleted = isInScope ? await deleteUsageForProject(ctx, project._id, PURGE_BATCH_SIZE) : 0;
    await ctx.scheduler.runAfter(0, internal.usage._deleteWorkspaceUsage, {
      ...args,
      after: deleted >= PURGE_BATCH_SIZE ? after : project._creationTime,
    });
    return null;
  },
});

/** Deletes what is older than the docs promise. Copies on a platform stay until they are retired. */
export const _purge = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => {
    const now = Date.now();
    await startRecording(ctx, now);

    const days = await ctx.db
      .query("consumerDay")
      .withIndex("by_day", (q) => q.lt("day", toDay(now) - DAY_RETENTION_DAYS))
      .take(PURGE_BATCH_SIZE);
    for (const row of days) await ctx.db.delete(row._id);
    let deleted = days.length;

    const isExpired = (consumer: Consumer): boolean => {
      const { confirmedState, lastSeenAt } = consumer;
      if (consumer.kind === "platform" && confirmedState !== "retired") return false;
      const limit = consumer.kind === "preview" ? PREVIEW_RETENTION_DAYS : CONSUMER_RETENTION_DAYS;
      return lastSeenAt < now - limit * DAY_MS;
    };
    for (const [kind, limit] of [
      ["preview", PREVIEW_RETENTION_DAYS],
      [null, CONSUMER_RETENTION_DAYS],
    ] as const) {
      const old = await ctx.db
        .query("consumer")
        .withIndex("by_lastSeenAt", (q) => q.lt("lastSeenAt", now - limit * DAY_MS))
        .filter((q) =>
          kind === null
            ? q.or(q.neq(q.field("kind"), "platform"), q.eq(q.field("confirmedState"), "retired"))
            : q.eq(q.field("kind"), kind),
        )
        .take(PURGE_BATCH_SIZE);
      for (const consumer of old.filter(isExpired)) {
        if (deleted >= PURGE_BATCH_SIZE) break;
        deleted += await deleteConsumer(ctx, consumer._id, PURGE_BATCH_SIZE - deleted);
      }
    }
    const hasMore = deleted >= PURGE_BATCH_SIZE;
    if (hasMore) await ctx.scheduler.runAfter(0, internal.usage._purge, {});
    if (deleted > 0) log.info("Old usage deleted", { deleted });
    return { deleted, hasMore };
  },
});
