import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { createError, ErrorCode } from "./errors";
import { ErrorSeverity } from "./types";

export const AUDIT_EXPORT_VERSION = 1;
export const MAX_AUDIT_WEBHOOK_URL_LENGTH = 2048;
export const MAX_AUDIT_WEBHOOK_ATTEMPTS = 5;
export const AUDIT_WEBHOOK_RETRY_BASE_MS = 30_000;
export const MAX_AUDIT_WEBHOOK_RETRY_MS = 60 * 60 * 1000;
export const MAX_AUDIT_EXPORT_EVENTS = 1_000;
export const MAX_AUDIT_EXPORT_BYTES = 900_000;

export type AuditEventMetadata = Record<string, string | number | boolean>;

export type AuditLogSource = Pick<
  Doc<"actionLog">,
  | "_id"
  | "action"
  | "timestamp"
  | "userId"
  | "projectId"
  | "projectName"
  | "environmentId"
  | "environmentName"
  | "metadata"
>;

export interface AuditEvent {
  id: string;
  type: "relic.audit";
  version: number;
  action: string;
  timestamp: number;
  timestampIso: string;
  workspaceId: string;
  actorId: string;
  projectId: string | null;
  projectName: string | null;
  projectSlug: string | null;
  environmentId: string | null;
  environmentName: string | null;
  metadata: AuditEventMetadata;
}

/**
 * One JSON line that works as a Datadog log intake item and a Splunk HEC event:
 * Datadog reads message/ddsource/service/ddtags/date, Splunk reads event/time/host/source/sourcetype.
 */
export interface AuditLogLine {
  // Splunk HTTP Event Collector envelope.
  time: number;
  host: string;
  source: string;
  sourcetype: string;
  event: AuditEvent;
  // Datadog Logs HTTP intake.
  message: string;
  ddsource: string;
  service: string;
  ddtags: string;
  date: number;
  status: "info";
}

// Action log metadata is already metadata-only, but keep the export on an explicit allowlist so a
// future field can never accidentally carry a secret value into a SIEM.
const ALLOWED_METADATA_KEYS = new Set<string>([
  "secretId",
  "key",
  "newKey",
  "folderId",
  "folderName",
  "environmentName",
  "affectedValueCount",
  "deleteCount",
  "exportCount",
  "exportFormat",
  "sharedUserId",
  "sharedUserEmail",
  "shareId",
  "reason",
  "oldKeyVersion",
  "newKeyVersion",
  "keyRotated",
  "secretsReEncrypted",
  "sharesUpdated",
  "historyReEncrypted",
  "historyPurged",
  "restoredVersion",
  "wasDeleted",
  "apiKeyPrefix",
  "pushTarget",
  "pushDestination",
  "pushDryRun",
  "rotateEveryDays",
  "allKeys",
  "resetWith",
  "removedCopies",
  "passkeyName",
  "deviceName",
  "agentRunId",
  "agentRule",
  "agentProfile",
  "agentApproval",
  "agentDenial",
  "agentStarted",
  "exitCode",
  "signal",
  "timedOut",
  "durationMs",
  "appName",
  "appState",
  "revokedCount",
  "usageRecording",
  "usageDeleted",
]);

export function sanitizeAuditMetadata(
  metadata: Doc<"actionLog">["metadata"] | undefined,
): AuditEventMetadata {
  if (!metadata) return {};

  const safe: AuditEventMetadata = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!ALLOWED_METADATA_KEYS.has(key)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      safe[key] = value;
    }
  }
  if (metadata.agentKeys?.length) safe.agentKeys = metadata.agentKeys.join(",");
  return safe;
}

export function buildAuditEvent(
  log: AuditLogSource,
  options: { projectSlug?: string; workspaceId?: string } = {},
): AuditEvent {
  const metadata = sanitizeAuditMetadata(log.metadata);
  const environmentName = log.environmentName ?? log.metadata?.environmentName ?? null;

  return {
    id: String(log._id),
    type: "relic.audit",
    version: AUDIT_EXPORT_VERSION,
    action: log.action,
    timestamp: log.timestamp,
    timestampIso: new Date(log.timestamp).toISOString(),
    workspaceId: options.workspaceId ?? log.userId,
    actorId: log.userId,
    projectId: log.projectId ? String(log.projectId) : null,
    projectName: log.projectName ?? null,
    projectSlug: options.projectSlug ?? null,
    environmentId: log.environmentId ? String(log.environmentId) : null,
    environmentName,
    metadata,
  };
}

function describeAuditEvent(event: AuditEvent): string {
  const parts = [`relic audit ${event.action}`];
  if (event.projectName) parts.push(`project=${event.projectName}`);
  if (event.environmentName) parts.push(`environment=${event.environmentName}`);
  if (typeof event.metadata.key === "string") parts.push(`key=${event.metadata.key}`);
  if (typeof event.metadata.sharedUserEmail === "string") {
    parts.push(`user=${event.metadata.sharedUserEmail}`);
  }
  return parts.join(" ");
}

export function buildAuditLogLine(
  log: AuditLogSource,
  options: { projectSlug?: string; workspaceId?: string } = {},
): AuditLogLine {
  const event = buildAuditEvent(log, options);
  const tags = [
    "source:relic",
    `action:${event.action}`,
    event.projectSlug ? `project:${event.projectSlug}` : undefined,
    event.environmentName ? `environment:${event.environmentName}` : undefined,
  ].filter((tag): tag is string => tag !== undefined);

  return {
    time: Math.floor(event.timestamp / 1000),
    host: "relic",
    source: "relic",
    sourcetype: "relic:audit",
    event,
    message: describeAuditEvent(event),
    ddsource: "relic",
    service: "relic-audit",
    ddtags: tags.join(","),
    date: event.timestamp,
    status: "info",
  };
}

export function formatAuditLogLine(
  log: AuditLogSource,
  options: { projectSlug?: string; workspaceId?: string } = {},
): string {
  return JSON.stringify(buildAuditLogLine(log, options));
}

function isPrivateIpv4(hostname: string): boolean {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;

  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part < 0 || part > 255)) return true;

  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateHostname(rawHostname: string): boolean {
  const hostname = rawHostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return true;
  }
  if (isPrivateIpv4(hostname)) return true;
  if (hostname.includes(":")) {
    return (
      hostname === "::" ||
      hostname === "::1" ||
      hostname.startsWith("fc") ||
      hostname.startsWith("fd") ||
      hostname.startsWith("fe80") ||
      hostname.startsWith("::ffff:")
    );
  }
  return false;
}

export function validateAuditWebhookUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_AUDIT_WEBHOOK_URL_LENGTH) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: `Webhook URL must be between 1 and ${MAX_AUDIT_WEBHOOK_URL_LENGTH} characters`,
      severity: ErrorSeverity.Medium,
    });
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "Enter a valid webhook URL",
      severity: ErrorSeverity.Medium,
    });
  }

  if (url.protocol !== "https:") {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "Webhook URL must use HTTPS",
      severity: ErrorSeverity.Medium,
    });
  }
  if (url.username || url.password) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "Webhook URL must not include credentials",
      severity: ErrorSeverity.Medium,
    });
  }
  if (!url.hostname || isPrivateHostname(url.hostname)) {
    createError({
      code: ErrorCode.INVALID_ARGUMENTS,
      message: "Webhook URL must point to a public host",
      severity: ErrorSeverity.Medium,
    });
  }

  return url.toString();
}

export function generateAuditWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `whsec_${btoa(String.fromCharCode(...Array.from(bytes)))}`;
}

export function auditWebhookRetryDelayMs(attempts: number): number {
  return Math.min(
    AUDIT_WEBHOOK_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1),
    MAX_AUDIT_WEBHOOK_RETRY_MS,
  );
}

// Exports and agent runs can come from a service account or a shared collaborator, so those
// actions belong to the project owner's workspace. Every other action is written by its actor.
const PROJECT_OWNER_WORKSPACE_ACTIONS = new Set<string>([
  "secret.exported",
  "secrets.bulk_exported",
  "secrets.pushed",
  "agent.requested",
  "agent.approved",
  "agent.denied",
  "agent.finished",
  "app.retired",
  "app.state_confirmed",
  "usage.recording_changed",
]);

/** Queues one webhook delivery for the workspace that owns the action's project (or the actor). */
export async function enqueueAuditWebhook(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  log: AuditLogSource,
): Promise<void> {
  let workspaceId = log.userId;
  let projectSlug: string | undefined;

  if (log.projectId && PROJECT_OWNER_WORKSPACE_ACTIONS.has(log.action)) {
    const project = await ctx.db.get(log.projectId);
    if (!project) return;
    workspaceId = project.ownerId;
    projectSlug = project.slug;
  }

  const webhook = await ctx.db
    .query("auditWebhook")
    .withIndex("by_user", (q) => q.eq("userId", workspaceId))
    .first();
  if (!webhook || !webhook.enabled) return;

  const eventId = String(log._id);
  const existing = await ctx.db
    .query("auditWebhookDelivery")
    .withIndex("by_webhook_event", (q) => q.eq("webhookId", webhook._id).eq("eventId", eventId))
    .first();
  if (existing) return;

  const now = Date.now();
  const deliveryId = await ctx.db.insert("auditWebhookDelivery", {
    webhookId: webhook._id,
    userId: workspaceId,
    eventId,
    payload: formatAuditLogLine(log, { projectSlug, workspaceId }),
    createdAt: now,
    attempts: 0,
    nextAttemptAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.audit._deliverAuditDelivery, { deliveryId });
}
