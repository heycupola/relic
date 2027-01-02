import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { createLogger } from "./logger";
import type { ConsumerInput, ConsumerKind, ConsumerState } from "./usageSchema";

const log = createLogger("usage");

const DAY_MS = 24 * 60 * 60 * 1000;

/** After this many days without a read, Relic suggests that a consumer is quiet. */
export const QUIET_AFTER_DAYS = 30;
/** A key that nothing read for this long counts as unread. */
export const UNREAD_AFTER_DAYS = 60;
export const DAY_RETENTION_DAYS = 90;
export const CONSUMER_RETENTION_DAYS = 400;
/** A preview lives for 7 days at most. */
export const PREVIEW_RETENTION_DAYS = 30;
/** Beyond this, new consumers of a project count toward the account or token they use. */
export const MAX_CONSUMERS_PER_PROJECT = 500;
const MAX_KEYS_PER_ENTRY = 4000;

const SERVER_OWNER = "*";

const REPOSITORY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*){0,7}$/;
const MAX_REPOSITORY_LENGTH = 140;
const DEVICE_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.'’()-]{0,63}$/u;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const toDay = (timestamp: number): number => Math.floor(timestamp / DAY_MS);
export const fromDay = (day: number): number => day * DAY_MS;

type Reader = Pick<QueryCtx, "db">;
type Writer = Pick<MutationCtx, "db">;

/** An organization decides for its projects, and the owner for personal ones. */
export function usageOwner(project: Pick<Doc<"project">, "ownerId" | "organizationId">): string {
  return project.organizationId ?? project.ownerId;
}

export async function findUsageSetting(
  ctx: Reader,
  owner: string,
): Promise<Doc<"usageSetting"> | null> {
  return await ctx.db
    .query("usageSetting")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .first();
}

/** Notes once when this server began to record, so that an empty record is not read as no use. */
export async function startRecording(ctx: Writer, now: number): Promise<void> {
  if (await findUsageSetting(ctx, SERVER_OWNER)) return;
  await ctx.db.insert("usageSetting", {
    owner: SERVER_OWNER,
    enabled: true,
    enabledAt: now,
    updatedAt: now,
  });
}

/** Whether a project records usage, and since when without a gap. */
export async function getRecording(
  ctx: Reader,
  project: Doc<"project">,
  now = Date.now(),
): Promise<{ enabled: boolean; since: number }> {
  const [server, setting] = await Promise.all([
    findUsageSetting(ctx, SERVER_OWNER),
    findUsageSetting(ctx, usageOwner(project)),
  ]);
  return {
    enabled: setting?.enabled ?? true,
    since: Math.max(
      server?.enabledAt ?? now,
      setting?.enabledAt ?? 0,
      project.usageSince ?? 0,
      project.createdAt,
    ),
  };
}

/** The credential behind a read, which the server knows by itself. */
export type Credential =
  | { type: "session"; userId: string }
  | { type: "apiKey"; userId: string; apiKeyId: Id<"apiKey"> }
  | { type: "serviceAccount"; serviceAccountId: Id<"serviceAccount"> };

interface ConsumerIdentity {
  identity: string;
  kind: ConsumerKind;
  name?: string;
  device?: string;
  userId?: string;
}

const matching = (value: string | undefined, pattern: RegExp, max = 64): string | undefined =>
  value !== undefined && value.length <= max && pattern.test(value) ? value : undefined;

/** Reads the same fields from the body of an HTTP request. Anything else is left out. */
export function parseConsumerInput(value: unknown): ConsumerInput | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const from = value as Record<string, unknown>;
  const text = (name: string) => (typeof from[name] === "string" ? from[name] : undefined);
  return {
    kind: text("kind"),
    repository: text("repository"),
    device: text("device"),
    deviceId: text("deviceId"),
    scope: text("scope"),
  };
}

function fallbackIdentity(credential: Credential): ConsumerIdentity {
  switch (credential.type) {
    case "serviceAccount":
      return { identity: `service:${credential.serviceAccountId}`, kind: "service" };
    case "apiKey":
      return {
        identity: `api_key:${credential.apiKeyId}`,
        kind: "api_key",
        userId: credential.userId,
      };
    case "session":
      return {
        identity: `unidentified:${credential.userId}`,
        kind: "unidentified",
        userId: credential.userId,
      };
  }
}

/**
 * Who reads. On a device, what a client says only adds a name to its account. In CI the repository
 * is the consumer, whichever token a job uses. Text that doesn't look like a name is dropped,
 * because it could be a value.
 */
export function identifyConsumer(
  credential: Credential,
  input: ConsumerInput | undefined,
): ConsumerIdentity {
  const fallback = fallbackIdentity(credential);
  const repository = matching(input?.repository, REPOSITORY_PATTERN, MAX_REPOSITORY_LENGTH);
  const deviceId = matching(input?.deviceId, DEVICE_ID_PATTERN);

  if (input?.kind === "ci" && repository) {
    return { identity: `ci:${repository.toLowerCase()}`, kind: "ci", name: repository };
  }
  if (credential.type === "serviceAccount") {
    const { kind } = input ?? {};
    return kind === "kubernetes" || kind === "terraform"
      ? { identity: `${kind}:${credential.serviceAccountId}`, kind }
      : fallback;
  }
  if (credential.type === "session" && deviceId) {
    if (input?.kind === "repository" || input?.kind === "agent") {
      return {
        identity: `${input.kind}:${credential.userId}:${deviceId}:${(repository ?? "").toLowerCase()}`,
        kind: input.kind,
        name: repository,
        device: matching(input.device, DEVICE_PATTERN),
        userId: credential.userId,
      };
    }
  }
  return fallback;
}

async function findConsumer(
  ctx: Reader,
  projectId: Id<"project">,
  identity: string,
): Promise<Doc<"consumer"> | null> {
  return await ctx.db
    .query("consumer")
    .withIndex("by_project_identity", (q) => q.eq("projectId", projectId).eq("identity", identity))
    .first();
}

async function upsertConsumer(
  ctx: Writer,
  projectId: Id<"project">,
  who: ConsumerIdentity,
  serviceAccountId: Id<"serviceAccount"> | undefined,
  fallback: ConsumerIdentity | undefined,
  now: number,
): Promise<Id<"consumer">> {
  const existing = await findConsumer(ctx, projectId, who.identity);
  if (existing) {
    const isNewAccount =
      serviceAccountId !== undefined && !existing.serviceAccountIds.includes(serviceAccountId);
    const isDue =
      toDay(existing.lastSeenAt) < toDay(now) ||
      (existing.confirmedAt !== undefined && existing.lastSeenAt <= existing.confirmedAt) ||
      existing.name !== who.name ||
      existing.device !== who.device ||
      isNewAccount;
    // Most reads change nothing, so that parallel jobs don't wait for each other.
    if (isDue) {
      await ctx.db.patch(existing._id, {
        lastSeenAt: now,
        name: who.name,
        device: who.device,
        ...(isNewAccount
          ? { serviceAccountIds: [...existing.serviceAccountIds, serviceAccountId] }
          : {}),
      });
    }
    return existing._id;
  }

  if (fallback && fallback.identity !== who.identity) {
    const known = await ctx.db
      .query("consumer")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(MAX_CONSUMERS_PER_PROJECT);
    if (known.length >= MAX_CONSUMERS_PER_PROJECT) {
      return await upsertConsumer(ctx, projectId, fallback, serviceAccountId, undefined, now);
    }
  }
  return await ctx.db.insert("consumer", {
    projectId,
    ...who,
    serviceAccountIds: serviceAccountId ? [serviceAccountId] : [],
    firstSeenAt: now,
    lastSeenAt: now,
  });
}

type UsedSecret = Pick<Doc<"secret">, "_id" | "key" | "scope">;

interface UsedKeys {
  environmentId: Id<"environment">;
  secrets: readonly UsedSecret[];
}

async function recordKeys(
  ctx: Writer,
  projectId: Id<"project">,
  consumerId: Id<"consumer">,
  { environmentId, secrets }: UsedKeys,
  now: number,
): Promise<void> {
  const day = toDay(now);
  const entry = await ctx.db
    .query("consumerKeys")
    .withIndex("by_consumer_environment", (q) =>
      q.eq("consumerId", consumerId).eq("environmentId", environmentId),
    )
    .first();
  const latest = new Map(entry?.keys.map((key) => [key.secretId, key]));
  const isNewToday = secrets.some((secret) => latest.get(secret._id)?.lastDay !== day);
  if (!isNewToday) return;

  for (const { _id: secretId } of secrets) {
    latest.set(secretId, {
      secretId,
      firstDay: latest.get(secretId)?.firstDay ?? day,
      lastDay: day,
    });
  }
  let keys = [...latest.values()];
  if (keys.length > MAX_KEYS_PER_ENTRY) {
    keys = keys.sort((a, b) => b.lastDay - a.lastDay).slice(0, MAX_KEYS_PER_ENTRY);
  }
  if (entry) await ctx.db.patch(entry._id, { keys });
  else await ctx.db.insert("consumerKeys", { consumerId, projectId, environmentId, keys });

  const today = await ctx.db
    .query("consumerDay")
    .withIndex("by_consumer_day", (q) =>
      q.eq("consumerId", consumerId).eq("day", day).eq("environmentId", environmentId),
    )
    .first();
  const names = [...new Set([...(today?.keys ?? []), ...secrets.map(({ key }) => key)])]
    .sort()
    .slice(0, MAX_KEYS_PER_ENTRY);
  if (today) await ctx.db.patch(today._id, { keys: names });
  else {
    await ctx.db.insert("consumerDay", { consumerId, projectId, environmentId, day, keys: names });
  }
}

async function isRecording(ctx: Writer, project: Doc<"project">, now: number): Promise<boolean> {
  const setting = await findUsageSetting(ctx, usageOwner(project));
  if (setting && !setting.enabled) return false;
  await startRecording(ctx, now);
  return true;
}

/**
 * Records that a consumer was given these keys. The server decides whether to record, so turning it
 * off also works for clients that don't know the setting.
 */
export async function recordUse(
  ctx: Writer,
  args: UsedKeys & {
    project: Doc<"project">;
    credential: Credential;
    consumer?: ConsumerInput;
    push?: { target: string; destination?: string; dryRun?: boolean };
    now?: number;
  },
): Promise<boolean> {
  const { project, credential, consumer, push, environmentId } = args;
  // A person who looks at a value, a leak scan or a dry run is not an app that needs the key.
  if (consumer?.kind === "inspect" || push?.dryRun) return false;
  const secrets = consumer?.scope
    ? args.secrets.filter((secret) => secret.scope === consumer.scope)
    : args.secrets;
  if (secrets.length === 0) return false;
  const now = args.now ?? Date.now();
  if (!(await isRecording(ctx, project, now))) return false;

  const serviceAccountId =
    credential.type === "serviceAccount" ? credential.serviceAccountId : undefined;
  const who: ConsumerIdentity = push
    ? {
        identity: `platform:${push.target}:${push.destination ?? ""}`,
        kind: "platform",
        name: push.destination ? `${push.target}: ${push.destination}` : push.target,
      }
    : identifyConsumer(credential, consumer);
  const consumerId = await upsertConsumer(
    ctx,
    project._id,
    who,
    serviceAccountId,
    fallbackIdentity(credential),
    now,
  );
  await recordKeys(ctx, project._id, consumerId, { environmentId, secrets }, now);
  return true;
}

/** A use that only the server can name: a preview, or a temporary access grant. */
export async function recordServerUse(
  ctx: Writer,
  args: UsedKeys & {
    project: Doc<"project">;
    userId: string;
    kind: "preview" | "grant";
    name?: string;
  },
): Promise<void> {
  const now = Date.now();
  if (args.secrets.length === 0 || !(await isRecording(ctx, args.project, now))) return;
  const { kind, name, userId } = args;
  const who = { identity: `${kind}:${userId}:${name ?? ""}`, kind, name, userId };
  const consumerId = await upsertConsumer(ctx, args.project._id, who, undefined, undefined, now);
  await recordKeys(ctx, args.project._id, consumerId, args, now);
}

export interface StateOfConsumer {
  state: ConsumerState;
  /** A person said so, and nothing since then speaks against it. */
  confirmed: boolean;
  suggestedState: "active" | "quiet";
  /** Someone retired it, and it read keys after that. */
  usedAfterRetirement: boolean;
}

/** A platform keeps its copy, so time without a push says nothing about it. */
export function stateOfConsumer(
  consumer: Pick<Doc<"consumer">, "kind" | "lastSeenAt" | "confirmedState" | "confirmedAt">,
  now = Date.now(),
): StateOfConsumer {
  const isQuiet = (since: number) =>
    consumer.kind !== "platform" && now - since >= QUIET_AFTER_DAYS * DAY_MS;
  const suggestedState = isQuiet(consumer.lastSeenAt) ? "quiet" : "active";
  const { confirmedState, confirmedAt } = consumer;
  if (confirmedState === undefined || confirmedAt === undefined) {
    return { state: suggestedState, confirmed: false, suggestedState, usedAfterRetirement: false };
  }
  const usedSince = consumer.lastSeenAt > confirmedAt;
  if (confirmedState === "retired") {
    return {
      state: "retired",
      confirmed: true,
      suggestedState,
      usedAfterRetirement: usedSince,
    };
  }
  const stillTrue =
    confirmedState === "quiet" ? !usedSince : !isQuiet(Math.max(consumer.lastSeenAt, confirmedAt));
  return {
    state: stillTrue ? confirmedState : suggestedState,
    confirmed: stillTrue,
    suggestedState,
    usedAfterRetirement: false,
  };
}

/** Deletes up to `limit` rows of a consumer, the consumer last. Below `limit` nothing is left. */
export async function deleteConsumer(
  ctx: Writer,
  consumerId: Id<"consumer">,
  limit: number,
): Promise<number> {
  const keys = await ctx.db
    .query("consumerKeys")
    .withIndex("by_consumer_environment", (q) => q.eq("consumerId", consumerId))
    .take(limit);
  const days = await ctx.db
    .query("consumerDay")
    .withIndex("by_consumer_day", (q) => q.eq("consumerId", consumerId))
    .take(Math.max(0, limit - keys.length) || 1);
  for (const row of [...keys, ...days]) await ctx.db.delete(row._id);
  const deleted = keys.length + days.length;
  if (deleted >= limit) return deleted;
  await ctx.db.delete(consumerId);
  return deleted + 1;
}

/** Deletes up to `limit` rows of what a project recorded. Below `limit` nothing is left. */
export async function deleteUsageForProject(
  ctx: Writer,
  projectId: Id<"project">,
  limit: number,
): Promise<number> {
  let deleted = 0;
  for (const table of ["consumerDay", "consumerKeys", "consumer"] as const) {
    if (deleted >= limit) return deleted;
    const rows = await ctx.db
      .query(table)
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(limit - deleted);
    for (const row of rows) await ctx.db.delete(row._id);
    deleted += rows.length;
  }
  if (deleted > 0) log.info("Usage deleted", { projectId, deleted });
  return deleted;
}

/** Deletes up to `limit` rows of what an account used in any project. Below `limit` nothing is left. */
export async function deleteUsageForUser(
  ctx: Writer,
  userId: string,
  limit: number,
): Promise<number> {
  let deleted = 0;
  while (deleted < limit) {
    const consumer = await ctx.db
      .query("consumer")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!consumer) break;
    deleted += await deleteConsumer(ctx, consumer._id, limit - deleted);
  }
  if (deleted >= limit) return deleted;
  const setting = await findUsageSetting(ctx, userId);
  if (setting) await ctx.db.delete(setting._id);
  return deleted;
}
