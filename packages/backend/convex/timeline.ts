import { type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  assertProjectAccess,
  assertProjectWriteAccess,
  canEditProject,
  getProjectRole,
} from "./lib/access";
import { getProjectOrThrow } from "./lib/data";
import { createError, ErrorCode, notFoundError } from "./lib/errors";
import { generateSlug } from "./lib/helpers";
import { protectedMutation, protectedQuery } from "./lib/middleware";
import { checkRateLimit } from "./lib/rateLimit";
import { ErrorSeverity, type ProtectedMutationCtx, type ProtectedQueryCtx } from "./lib/types";
import { STALE_PROJECT_KEY_MESSAGE } from "./secret";
import { getRetentionLimit, restoreSecretVersionCore } from "./secretHistory";

/** Secret rows in one location, deleted ones included. */
export const MAX_TIMELINE_SECRETS = 500;
export const MAX_TIMELINE_HISTORY_PER_SECRET = 100;
export const MAX_TIMELINE_HISTORY_ENTRIES = 8_000;
export const MAX_TIMELINE_HISTORY_BYTES = 8 * 1024 * 1024;
export const MAX_TIMELINE_RESTORE = 100;
export const MAX_TIMELINE_VERSION_HINTS = 5;
const MAX_KEY_ROTATIONS_SCANNED = 500;

const scopeValidator = v.union(v.literal("client"), v.literal("server"), v.literal("shared"));
const valueTypeValidator = v.union(v.literal("string"), v.literal("number"), v.literal("boolean"));

const statusValidator = v.union(
  v.literal("unchanged"),
  v.literal("changed"),
  v.literal("removed"),
  v.literal("added"),
  v.literal("renamed"),
  v.literal("unavailable"),
);

const blockedReasonValidator = v.union(
  v.literal("would_delete"),
  v.literal("renamed"),
  v.literal("name_in_use"),
  v.literal("retired_key"),
  v.literal("scope_change"),
  v.literal("unavailable"),
);

const unavailableReasonValidator = v.union(
  v.literal("pruned"),
  v.literal("purged"),
  v.literal("version_gap"),
  v.literal("restored_unrecorded"),
  v.literal("unrecorded_change"),
  v.literal("inconsistent"),
  v.literal("too_much_history"),
);

const versionValidator = v.object({
  version: v.number(),
  /** The value in this version was current until this time. */
  replacedAt: v.number(),
  changeType: v.union(v.literal("updated"), v.literal("deleted"), v.literal("restored")),
  scope: scopeValidator,
  valueType: valueTypeValidator,
  restorable: v.boolean(),
});

const timelineItemValidator = v.object({
  secretId: v.id("secret"),
  key: v.string(),
  keyAtTarget: v.union(v.string(), v.null()),
  status: statusValidator,
  isDeleted: v.boolean(),
  scope: scopeValidator,
  valueType: valueTypeValidator,
  revision: v.string(),
  target: v.union(versionValidator, v.null()),
  changes: v.array(v.union(v.literal("value"), v.literal("scope"), v.literal("valueType"))),
  restorable: v.boolean(),
  blockedReason: v.union(blockedReasonValidator, v.null()),
  unavailableReason: v.union(unavailableReasonValidator, v.null()),
  versionHints: v.array(versionValidator),
});

const timelinePlanValidator = v.object({
  projectId: v.id("project"),
  environmentId: v.id("environment"),
  environmentName: v.string(),
  folderId: v.union(v.id("folder"), v.null()),
  folderName: v.union(v.string(), v.null()),
  at: v.number(),
  generatedAt: v.number(),
  keyVersion: v.number(),
  retentionLimit: v.number(),
  historyPurgedAt: v.union(v.number(), v.null()),
  canRestore: v.boolean(),
  items: v.array(timelineItemValidator),
});

export type TimelineItem = Infer<typeof timelineItemValidator>;
export type TimelinePlan = Infer<typeof timelinePlanValidator>;
type TimelineVersion = Infer<typeof versionValidator>;
type BlockedReason = Infer<typeof blockedReasonValidator>;
export type UnavailableReason = Infer<typeof unavailableReasonValidator>;

type HistoryEntry = Doc<"secretHistory">;
type ReadCtx = Pick<QueryCtx, "db">;

export type Reconstruction<E> =
  | { kind: "absent" }
  | { kind: "current" }
  | { kind: "snapshot"; entry: E }
  | { kind: "unavailable"; reason: UnavailableReason };

/**
 * State of one secret row at `at`. Each history entry holds the value that was current until
 * `changedAt`; restoring a deleted secret writes no entry, so its time is only known from
 * `valueChangedAt` while nothing has changed since. Missing coverage is reported, never filled.
 */
export function reconstructAt<E extends Pick<HistoryEntry, "version" | "changedAt" | "changeType">>(
  secret: Pick<Doc<"secret">, "createdAt" | "updatedAt" | "isDeleted" | "valueChangedAt">,
  entries: E[],
  at: number,
  historyPurgedAt: number | null,
  truncated = false,
): Reconstruction<E> {
  if (secret.createdAt > at) return { kind: "absent" };
  if (secret.updatedAt <= at) return secret.isDeleted ? { kind: "absent" } : { kind: "current" };
  if (truncated) return { kind: "unavailable", reason: "too_much_history" };

  for (let i = 1; i < entries.length; i++) {
    if (entries[i]!.changedAt < entries[i - 1]!.changedAt) {
      return { kind: "unavailable", reason: "inconsistent" };
    }
  }

  const nextIndex = entries.findIndex((entry) => entry.changedAt > at);
  const next = nextIndex === -1 ? undefined : entries[nextIndex];
  const previous = nextIndex === -1 ? entries.at(-1) : entries[nextIndex - 1];

  // A purge drops entries written before it, and versions can be reused afterwards.
  const windowStart = previous?.changedAt ?? secret.createdAt;
  if (historyPurgedAt !== null && historyPurgedAt > windowStart) {
    return { kind: "unavailable", reason: "purged" };
  }

  if (!next) {
    if (secret.isDeleted) {
      return previous?.changeType === "deleted"
        ? { kind: "absent" }
        : { kind: "unavailable", reason: "unrecorded_change" };
    }
    if (previous?.changeType !== "deleted") return { kind: "current" };
    const restoredAt = secret.valueChangedAt;
    if (restoredAt === undefined || restoredAt <= previous.changedAt) {
      return { kind: "unavailable", reason: "restored_unrecorded" };
    }
    return restoredAt <= at ? { kind: "current" } : { kind: "absent" };
  }

  if (previous) {
    if (next.version !== previous.version + 1)
      return { kind: "unavailable", reason: "version_gap" };
    if (previous.changeType === "deleted") {
      return { kind: "unavailable", reason: "restored_unrecorded" };
    }
  } else if (next.version !== 1) {
    return { kind: "unavailable", reason: "pruned" };
  }

  return { kind: "snapshot", entry: next };
}

function blockedReasonFor(
  secret: Doc<"secret">,
  entry: HistoryEntry,
  project: Doc<"project">,
  nameInUse: boolean,
): BlockedReason | null {
  if (entry.key !== secret.key) return "renamed";
  if (entry.encryptionKeyVersion !== project.keyVersion) return "retired_key";
  if (secret.isDeleted) return nameInUse ? "name_in_use" : null;
  return entry.scope === secret.scope ? null : "scope_change";
}

function describeVersion(entry: HistoryEntry, restorable: boolean): TimelineVersion {
  return {
    version: entry.version,
    replacedAt: entry.changedAt,
    changeType: entry.changeType,
    scope: entry.scope,
    valueType: entry.valueType,
    restorable,
  };
}

/** Retained versions nearest after `at` first, then the latest ones before it. */
function pickVersionHints(entries: HistoryEntry[], at: number): HistoryEntry[] {
  const after = entries.filter((entry) => entry.changedAt > at);
  const before = entries.filter((entry) => entry.changedAt <= at).reverse();
  return [...after, ...before]
    .slice(0, MAX_TIMELINE_VERSION_HINTS)
    .sort((a, b) => a.version - b.version);
}

function buildItem(args: {
  secret: Doc<"secret">;
  entries: HistoryEntry[];
  reconstruction: Reconstruction<HistoryEntry>;
  project: Doc<"project">;
  nameInUse: boolean;
  at: number;
}): TimelineItem | null {
  const { secret, entries, reconstruction, project, nameInUse, at } = args;
  const base = {
    secretId: secret._id,
    key: secret.key,
    isDeleted: secret.isDeleted,
    scope: secret.scope,
    valueType: secret.valueType,
    revision: String(secret.updatedAt),
    target: null,
    changes: [],
    unavailableReason: null,
    versionHints: [],
  };

  switch (reconstruction.kind) {
    case "absent":
      if (secret.isDeleted) return null;
      return {
        ...base,
        keyAtTarget: null,
        status: "added",
        restorable: false,
        blockedReason: "would_delete",
      };
    case "current":
      return {
        ...base,
        keyAtTarget: secret.key,
        status: "unchanged",
        restorable: false,
        blockedReason: null,
      };
    case "unavailable":
      return {
        ...base,
        keyAtTarget: null,
        status: "unavailable",
        restorable: false,
        blockedReason: "unavailable",
        unavailableReason: reconstruction.reason,
        versionHints: pickVersionHints(entries, at).map((entry) =>
          describeVersion(entry, blockedReasonFor(secret, entry, project, nameInUse) === null),
        ),
      };
    case "snapshot": {
      const entry = reconstruction.entry;
      const blockedReason = blockedReasonFor(secret, entry, project, nameInUse);
      const changes: TimelineItem["changes"] = [];
      if (!secret.isDeleted) {
        if (entry.encryptedValue !== secret.encryptedValue) changes.push("value");
        if (entry.scope !== secret.scope) changes.push("scope");
        if (entry.valueType !== secret.valueType) changes.push("valueType");
        if (changes.length === 0 && entry.key === secret.key) {
          return {
            ...base,
            keyAtTarget: secret.key,
            status: "unchanged",
            restorable: false,
            blockedReason: null,
          };
        }
      }
      return {
        ...base,
        keyAtTarget: entry.key,
        status: entry.key !== secret.key ? "renamed" : secret.isDeleted ? "removed" : "changed",
        target: describeVersion(entry, blockedReason === null),
        changes,
        restorable: blockedReason === null,
        blockedReason,
      };
    }
  }
}

function assertTargetTime(at: number, now: number): void {
  if (!Number.isFinite(at) || at < 0 || at > now) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "The target time must be a valid time in the past",
      severity: ErrorSeverity.Low,
    });
  }
}

function folderNotFound(name: string, environmentName: string): never {
  return createError({
    code: ErrorCode.FOLDER_NOT_FOUND,
    message: `Folder "${name}" not found in ${environmentName}. Time travel does not recreate deleted folders.`,
    severity: ErrorSeverity.Low,
  });
}

async function resolveLocationByName(
  ctx: ReadCtx,
  project: Doc<"project">,
  environmentName: string,
  folderName: string | undefined,
): Promise<{ environment: Doc<"environment">; folder: Doc<"folder"> | null }> {
  const environment = await ctx.db
    .query("environment")
    .withIndex("by_project_and_slug", (q) =>
      q.eq("projectId", project._id).eq("slug", generateSlug(environmentName)),
    )
    .first();
  if (!environment) notFoundError("environment", ErrorSeverity.Low);

  if (folderName === undefined) return { environment, folder: null };

  const folder = await ctx.db
    .query("folder")
    .withIndex("by_environment_and_slug", (q) =>
      q.eq("environmentId", environment._id).eq("slug", generateSlug(folderName)),
    )
    .first();
  if (!folder) folderNotFound(folderName, environment.name);
  return { environment, folder };
}

async function loadLocationById(
  ctx: ReadCtx,
  project: Doc<"project">,
  environmentId: Id<"environment">,
  folderId: Id<"folder"> | undefined,
): Promise<{ environment: Doc<"environment">; folder: Doc<"folder"> | null }> {
  const environment = await ctx.db.get(environmentId);
  if (!environment || environment.projectId !== project._id) {
    notFoundError("environment", ErrorSeverity.Low);
  }
  if (!folderId) return { environment, folder: null };

  const folder = await ctx.db.get(folderId);
  if (!folder || folder.environmentId !== environment._id) {
    createError({
      code: ErrorCode.FOLDER_NOT_FOUND,
      message: "Folder not found. Time travel does not recreate deleted folders.",
      severity: ErrorSeverity.Low,
    });
  }
  return { environment, folder };
}

async function loadLocationSecrets(
  ctx: ReadCtx,
  environmentId: Id<"environment">,
  folderId: Id<"folder"> | undefined,
): Promise<Doc<"secret">[]> {
  const rows = await ctx.db
    .query("secret")
    .withIndex("by_env_folder_key", (q) =>
      q.eq("environmentId", environmentId).eq("folderId", folderId),
    )
    .take(MAX_TIMELINE_SECRETS + 1);

  if (rows.length > MAX_TIMELINE_SECRETS) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message: `This location has more than ${MAX_TIMELINE_SECRETS} secrets, including deleted ones. Time travel cannot compare it in one request.`,
      severity: ErrorSeverity.Low,
    });
  }
  return rows;
}

/**
 * Latest key rotation that may have discarded history; entries written before it can be
 * missing. Rotations without a purge count are treated as purging.
 */
async function loadHistoryPurgedAt(ctx: ReadCtx, projectId: Id<"project">): Promise<number | null> {
  const rotations = await ctx.db
    .query("keyRotation")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .order("desc")
    .take(MAX_KEY_ROTATIONS_SCANNED);

  const purging = rotations.find((rotation) => rotation.historyPurged !== 0);
  if (purging) return purging.createdAt;
  if (rotations.length === MAX_KEY_ROTATIONS_SCANNED) return rotations.at(-1)!.createdAt;
  return null;
}

type ReadBudget = { entries: number; bytes: number };

async function loadHistory(
  ctx: ReadCtx,
  secretId: Id<"secret">,
  budget: ReadBudget,
): Promise<{ entries: HistoryEntry[]; truncated: boolean }> {
  const newestFirst = await ctx.db
    .query("secretHistory")
    .withIndex("by_secret_version", (q) => q.eq("secretId", secretId))
    .order("desc")
    .take(MAX_TIMELINE_HISTORY_PER_SECRET + 1);

  budget.entries += newestFirst.length;
  for (const entry of newestFirst) budget.bytes += entry.encryptedValue.length;
  if (budget.entries > MAX_TIMELINE_HISTORY_ENTRIES || budget.bytes > MAX_TIMELINE_HISTORY_BYTES) {
    createError({
      code: ErrorCode.INVALID_OPERATION,
      message:
        "This location has too much history to compare in one request. Narrow it with a folder.",
      severity: ErrorSeverity.Low,
    });
  }

  return {
    entries: newestFirst.slice(0, MAX_TIMELINE_HISTORY_PER_SECRET).reverse(),
    truncated: newestFirst.length > MAX_TIMELINE_HISTORY_PER_SECRET,
  };
}

async function isNameInUse(ctx: ReadCtx, secret: Doc<"secret">): Promise<boolean> {
  const live = await ctx.db
    .query("secret")
    .withIndex("by_env_folder_key", (q) =>
      q
        .eq("environmentId", secret.environmentId)
        .eq("folderId", secret.folderId)
        .eq("key", secret.key)
        .eq("isDeleted", false),
    )
    .first();
  return live !== null && live._id !== secret._id;
}

const STATUS_ORDER: Record<TimelineItem["status"], number> = {
  changed: 0,
  removed: 1,
  renamed: 2,
  unavailable: 3,
  added: 4,
  unchanged: 5,
};

export const getTimelinePlan = protectedQuery({
  args: {
    projectId: v.id("project"),
    environmentName: v.string(),
    folderName: v.optional(v.string()),
    at: v.number(),
  },
  returns: timelinePlanValidator,
  handler: async (
    ctx: ProtectedQueryCtx,
    args: {
      projectId: Id<"project">;
      environmentName: string;
      folderName?: string;
      at: number;
    },
  ): Promise<TimelinePlan> => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectAccess(ctx, project);

    const now = Date.now();
    assertTargetTime(args.at, now);

    const { environment, folder } = await resolveLocationByName(
      ctx,
      project,
      args.environmentName,
      args.folderName,
    );
    const rows = await loadLocationSecrets(ctx, environment._id, folder?._id);
    const historyPurgedAt = await loadHistoryPurgedAt(ctx, project._id);
    const liveKeys = new Set(rows.filter((row) => !row.isDeleted).map((row) => row.key));

    const budget: ReadBudget = { entries: 0, bytes: 0 };
    const items: TimelineItem[] = [];
    for (const secret of rows) {
      const needsHistory = secret.createdAt <= args.at && secret.updatedAt > args.at;
      const history = needsHistory
        ? await loadHistory(ctx, secret._id, budget)
        : { entries: [], truncated: false };
      const item = buildItem({
        secret,
        entries: history.entries,
        reconstruction: reconstructAt(
          secret,
          history.entries,
          args.at,
          historyPurgedAt,
          history.truncated,
        ),
        project,
        nameInUse: secret.isDeleted && liveKeys.has(secret.key),
        at: args.at,
      });
      if (item) items.push(item);
    }

    items.sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.key.localeCompare(b.key) ||
        Number(a.isDeleted) - Number(b.isDeleted),
    );

    return {
      projectId: project._id,
      environmentId: environment._id,
      environmentName: environment.name,
      folderId: folder?._id ?? null,
      folderName: folder?.name ?? null,
      at: args.at,
      generatedAt: now,
      keyVersion: project.keyVersion,
      retentionLimit: await getRetentionLimit(ctx, project),
      historyPurgedAt,
      canRestore: canEditProject(await getProjectRole(ctx, project, ctx.userId)),
      items,
    };
  },
});

const BLOCKED_MESSAGES: Record<BlockedReason, string> = {
  would_delete: "it did not exist at that time, and time travel never deletes secrets",
  renamed: "it was renamed since then, and a restore would not bring the old name back",
  name_in_use: "another secret now uses its name",
  retired_key: "that version was encrypted with a retired project key",
  scope_change: "its scope changed since then, and time travel never changes scope",
  unavailable: "its state at that time is not available from retained history",
};

function rejectSelection(key: string, reason: string): never {
  return createError({
    code: ErrorCode.INVALID_OPERATION,
    message: `Cannot restore ${key}: ${reason}. Nothing was restored.`,
    severity: ErrorSeverity.Low,
  });
}

export const restoreTimelineSelection = protectedMutation({
  args: {
    projectId: v.id("project"),
    environmentId: v.id("environment"),
    folderId: v.optional(v.id("folder")),
    at: v.number(),
    expectedKeyVersion: v.number(),
    selections: v.array(
      v.object({
        secretId: v.id("secret"),
        version: v.number(),
        revision: v.string(),
        explicit: v.boolean(),
      }),
    ),
  },
  returns: v.object({
    restored: v.array(
      v.object({
        secretId: v.id("secret"),
        key: v.string(),
        version: v.number(),
        wasDeleted: v.boolean(),
        explicit: v.boolean(),
      }),
    ),
  }),
  handler: async (
    ctx: ProtectedMutationCtx,
    args: {
      projectId: Id<"project">;
      environmentId: Id<"environment">;
      folderId?: Id<"folder">;
      at: number;
      expectedKeyVersion: number;
      selections: Array<{
        secretId: Id<"secret">;
        version: number;
        revision: string;
        explicit: boolean;
      }>;
    },
  ) => {
    const project = await getProjectOrThrow(ctx, args.projectId);
    await assertProjectWriteAccess(ctx, project);
    await checkRateLimit(ctx, "write");

    if (args.expectedKeyVersion !== project.keyVersion) {
      createError({
        code: ErrorCode.INVALID_RESOURCE_STATE,
        message: STALE_PROJECT_KEY_MESSAGE,
        severity: ErrorSeverity.Medium,
      });
    }
    assertTargetTime(args.at, Date.now());

    if (args.selections.length === 0 || args.selections.length > MAX_TIMELINE_RESTORE) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: `Select between 1 and ${MAX_TIMELINE_RESTORE} secrets to restore`,
        severity: ErrorSeverity.Low,
      });
    }
    if (new Set(args.selections.map((s) => s.secretId)).size !== args.selections.length) {
      createError({
        code: ErrorCode.INVALID_ARGUMENTS,
        message: "Each secret can be selected only once",
        severity: ErrorSeverity.Low,
      });
    }

    const { environment, folder } = await loadLocationById(
      ctx,
      project,
      args.environmentId,
      args.folderId,
    );
    const historyPurgedAt = await loadHistoryPurgedAt(ctx, project._id);
    const budget: ReadBudget = { entries: 0, bytes: 0 };
    const keys = new Set<string>();
    const planned: Array<{ secret: Doc<"secret">; version: number; explicit: boolean }> = [];

    for (const selection of args.selections) {
      const secret = await ctx.db.get(selection.secretId);
      if (
        !secret ||
        secret.projectId !== project._id ||
        secret.environmentId !== environment._id ||
        secret.folderId !== (folder?._id ?? undefined)
      ) {
        createError({
          code: ErrorCode.INVALID_ARGUMENTS,
          message: "A selected secret is not in this location",
          severity: ErrorSeverity.Medium,
        });
      }
      if (String(secret.updatedAt) !== selection.revision) {
        createError({
          code: ErrorCode.INVALID_RESOURCE_STATE,
          message: `${secret.key} changed after the plan was made. Review the timeline again; nothing was restored.`,
          severity: ErrorSeverity.Low,
        });
      }
      if (keys.has(secret.key)) {
        createError({
          code: ErrorCode.INVALID_ARGUMENTS,
          message: `Select only one secret named ${secret.key}`,
          severity: ErrorSeverity.Low,
        });
      }
      keys.add(secret.key);

      const history = await loadHistory(ctx, secret._id, budget);
      const nameInUse = secret.isDeleted && (await isNameInUse(ctx, secret));
      const reconstruction = reconstructAt(
        secret,
        history.entries,
        args.at,
        historyPurgedAt,
        history.truncated,
      );

      if (selection.explicit) {
        if (reconstruction.kind !== "unavailable") {
          rejectSelection(
            secret.key,
            "its state at that time is known, so pick it without an explicit version",
          );
        }
        const entry = history.entries.find((e) => e.version === selection.version);
        if (!entry) rejectSelection(secret.key, `version ${selection.version} is not retained`);
        const blocked = blockedReasonFor(secret, entry, project, nameInUse);
        if (blocked) rejectSelection(secret.key, BLOCKED_MESSAGES[blocked]);
      } else {
        const item = buildItem({
          secret,
          entries: history.entries,
          reconstruction,
          project,
          nameInUse,
          at: args.at,
        });
        if (!item || item.status === "unchanged") {
          rejectSelection(secret.key, "it is unchanged since that time");
        }
        if (item.blockedReason) rejectSelection(secret.key, BLOCKED_MESSAGES[item.blockedReason]);
        if (item.target?.version !== selection.version) {
          rejectSelection(secret.key, "the plan no longer matches retained history");
        }
      }

      planned.push({ secret, version: selection.version, explicit: selection.explicit });
    }

    const reason = `timeline:${new Date(args.at).toISOString()}`;
    const restored: Array<{
      secretId: Id<"secret">;
      key: string;
      version: number;
      wasDeleted: boolean;
      explicit: boolean;
    }> = [];
    for (const { secret, version, explicit } of planned) {
      const { wasDeleted } = await restoreSecretVersionCore(ctx, project, secret, version, {
        reason: explicit ? `${reason}:explicit` : reason,
      });
      restored.push({ secretId: secret._id, key: secret.key, version, wasDeleted, explicit });
    }

    return { restored };
  },
});
