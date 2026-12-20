import { api, type Id } from "@repo/backend";
import type { ConvexHttpClient } from "convex/browser";
import pc from "picocolors";
import { formatRelativeTime, parseVersion } from "./history";
import type { SecretScope } from "./types";

export const MAX_TIMELINE_RESTORE = 100;

export class TimelineInputError extends Error {}

export type WithClient = <T>(fn: (client: ConvexHttpClient) => Promise<T>) => Promise<T>;

export type TimelineStatus =
  | "unchanged"
  | "changed"
  | "removed"
  | "added"
  | "renamed"
  | "unavailable";

export type TimelineBlockedReason =
  | "would_delete"
  | "renamed"
  | "name_in_use"
  | "retired_key"
  | "scope_change"
  | "unavailable";

export type TimelineUnavailableReason =
  | "pruned"
  | "purged"
  | "version_gap"
  | "restored_unrecorded"
  | "unrecorded_change"
  | "inconsistent"
  | "too_much_history";

type ValueType = "string" | "number" | "boolean";

export interface TimelineVersion {
  version: number;
  /** The value in this version was current until this time. */
  replacedAt: number;
  changeType: "updated" | "deleted" | "restored";
  scope: SecretScope;
  valueType: ValueType;
  restorable: boolean;
}

export interface TimelineItem {
  secretId: string;
  key: string;
  keyAtTarget: string | null;
  status: TimelineStatus;
  isDeleted: boolean;
  scope: SecretScope;
  valueType: ValueType;
  revision: string;
  target: TimelineVersion | null;
  changes: Array<"value" | "scope" | "valueType">;
  restorable: boolean;
  blockedReason: TimelineBlockedReason | null;
  unavailableReason: TimelineUnavailableReason | null;
  versionHints: TimelineVersion[];
}

export interface TimelinePlan {
  projectId: string;
  environmentId: string;
  environmentName: string;
  folderId: string | null;
  folderName: string | null;
  at: number;
  generatedAt: number;
  keyVersion: number;
  retentionLimit: number;
  historyPurgedAt: number | null;
  canRestore: boolean;
  items: TimelineItem[];
}

export interface RestoreRequest {
  key: string;
  version: number | null;
}

export interface TimelineSelection {
  secretId: string;
  key: string;
  version: number;
  revision: string;
  explicit: boolean;
  wasDeleted: boolean;
}

export interface TimelineRestored {
  secretId: string;
  key: string;
  version: number;
  wasDeleted: boolean;
  explicit: boolean;
}

const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/i;
const AT_EXAMPLE = "2026-12-01T09:30:00Z";

/** Requires an explicit timezone so the same input means the same instant on every machine. */
export function parseAtTimestamp(input: string, now = Date.now()): number {
  const match = ISO_TIMESTAMP.exec(input.trim());
  if (!match) {
    throw new TimelineInputError(
      `--at must be an ISO 8601 time with a timezone, such as ${AT_EXAMPLE}`,
    );
  }

  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  const millis = Number((match[7] ?? "0").padEnd(3, "0"));
  const wallClock = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!, millis);
  const parsed = new Date(wallClock);
  const zone = match[8]!.toUpperCase();
  const offsetHours = zone === "Z" ? 0 : Number(zone.slice(1, 3));
  const offsetMinutes = zone === "Z" ? 0 : Number(zone.slice(4, 6));

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month! - 1 ||
    parsed.getUTCDate() !== day ||
    parsed.getUTCHours() !== hour ||
    parsed.getUTCMinutes() !== minute ||
    parsed.getUTCSeconds() !== second ||
    offsetHours > 23 ||
    offsetMinutes > 59
  ) {
    throw new TimelineInputError(`--at is not a valid time: ${input.trim()}`);
  }

  const sign = zone.startsWith("-") ? -1 : 1;
  const at = wallClock - sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  if (at < 0 || at > now) throw new TimelineInputError("--at must be a time in the past");
  return at;
}

/** `KEY` restores the state at `--at`; `KEY@<version>` picks a retained version explicitly. */
export function parseRestoreList(input: string): RestoreRequest[] {
  const parts = input.split(",").map((part) => part.trim());
  if (parts.some((part) => part.length === 0)) {
    throw new TimelineInputError("--restore must be a comma-separated list of secret names.");
  }
  if (parts.length > MAX_TIMELINE_RESTORE) {
    throw new TimelineInputError(`--restore accepts at most ${MAX_TIMELINE_RESTORE} secrets.`);
  }

  const requests = parts.map((part): RestoreRequest => {
    if (part.includes("*")) {
      throw new TimelineInputError(
        "--restore must name each secret explicitly; wildcards are not allowed.",
      );
    }
    const separator = part.lastIndexOf("@");
    if (separator === -1) return { key: part, version: null };

    const key = part.slice(0, separator).trim();
    const version = parseVersion(part.slice(separator + 1));
    if (!key || version === null) {
      throw new TimelineInputError(`"${part}" must be KEY or KEY@<version>, such as API_KEY@3.`);
    }
    return { key, version };
  });

  const seen = new Set<string>();
  for (const { key } of requests) {
    if (seen.has(key)) throw new TimelineInputError(`--restore lists ${key} more than once.`);
    seen.add(key);
  }
  return requests;
}

const UNAVAILABLE_NOTES: Record<TimelineUnavailableReason, string> = {
  pruned: "older versions were dropped by the history retention limit",
  purged: "a key rotation discarded history from that period",
  version_gap: "history is missing a version around that time",
  restored_unrecorded: "it was deleted and restored at a time history does not record",
  unrecorded_change: "it changed without a history entry",
  inconsistent: "its history timestamps are out of order",
  too_much_history: "it has more history than one request can read",
};

function blockedNote(item: TimelineItem): string {
  switch (item.blockedReason) {
    case "would_delete":
      return "created since then; a restore never deletes it";
    case "renamed":
      return `renamed from ${item.keyAtTarget} since then; not restored by name`;
    case "name_in_use":
      return "deleted since then, and another secret now uses the name";
    case "retired_key":
      return "that version uses a retired project key";
    case "scope_change":
      return `scope was ${item.target?.scope}, now ${item.scope}; time travel never changes scope`;
    case "unavailable":
      return UNAVAILABLE_NOTES[item.unavailableReason ?? "inconsistent"];
    case null:
      return "";
  }
}

function retainedVersionsNote(item: TimelineItem): string {
  const versions = item.versionHints.filter((hint) => hint.restorable).map((h) => `v${h.version}`);
  return versions.length > 0
    ? `retained: ${versions.join(", ")}`
    : "no restorable version retained";
}

function itemNote(item: TimelineItem): string {
  if (item.status === "unavailable") return `${blockedNote(item)}; ${retainedVersionsNote(item)}`;
  if (item.blockedReason) return blockedNote(item);
  if (item.status === "removed") return "deleted since then; a restore brings it back";
  if (item.status === "changed") {
    const labels = item.changes.map((change) => (change === "valueType" ? "type" : change));
    return `${labels.join(", ")} changed since then`;
  }
  return "";
}

function atTargetLabel(item: TimelineItem): string {
  switch (item.status) {
    case "changed":
    case "removed":
      return item.target ? `v${item.target.version}` : "-";
    case "renamed":
      return `was ${item.keyAtTarget}`;
    case "added":
      return "absent";
    case "unavailable":
      return "unknown";
    case "unchanged":
      return "same";
  }
}

function restoreLabel(item: TimelineItem): string {
  if (item.restorable) return "yes";
  if (item.status === "unavailable" && item.versionHints.some((hint) => hint.restorable)) {
    return "explicit";
  }
  return "no";
}

export function locationLabel(plan: Pick<TimelinePlan, "environmentName" | "folderName">): string {
  return plan.folderName ? `${plan.environmentName}/${plan.folderName}` : plan.environmentName;
}

export type TimelineSummary = Record<TimelineStatus, number> & { restorable: number };

export function summarizeTimeline(plan: TimelinePlan): TimelineSummary {
  const summary: TimelineSummary = {
    unchanged: 0,
    changed: 0,
    removed: 0,
    added: 0,
    renamed: 0,
    unavailable: 0,
    restorable: 0,
  };
  for (const item of plan.items) {
    summary[item.status]++;
    if (item.restorable) summary.restorable++;
  }
  return summary;
}

function colorStatus(status: TimelineStatus, text: string): string {
  switch (status) {
    case "changed":
    case "removed":
      return pc.yellow(text);
    case "unavailable":
      return pc.red(text);
    case "added":
    case "renamed":
      return pc.cyan(text);
    case "unchanged":
      return pc.dim(text);
  }
}

export function restoreCommand(plan: TimelinePlan, keys: string[]): string {
  const folder = plan.folderName ? ` -f ${plan.folderName}` : "";
  return `relic timeline -e ${plan.environmentName}${folder} --at ${new Date(plan.at).toISOString()} --restore ${keys.join(",")}`;
}

/** Names and metadata only; unchanged secrets are counted, not listed. */
export function formatTimelinePlan(plan: TimelinePlan, now = Date.now()): string[] {
  const when = new Date(plan.at).toISOString();
  const lines = [
    "",
    `  ${pc.bold(locationLabel(plan))} ${pc.dim(`compared with ${when} (${formatRelativeTime(plan.at, now)})`)}`,
    "",
  ];

  const rows = plan.items
    .filter((item) => item.status !== "unchanged")
    .map((item) => ({
      item,
      cells: [item.status, item.key, atTargetLabel(item), restoreLabel(item), itemNote(item)],
    }));

  if (rows.length === 0) {
    lines.push(pc.dim("  Nothing differs from retained history at that time."));
  } else {
    const header = ["STATUS", "KEY", "AT TARGET", "RESTORE", "NOTE"];
    const widths = header.map((title, column) =>
      Math.max(title.length, ...rows.map((row) => row.cells[column]!.length)),
    );
    const pad = (cells: string[]) =>
      cells.map((cell, column) =>
        column === cells.length - 1 ? cell : cell.padEnd(widths[column]!),
      );
    lines.push(pc.dim(`  ${pad(header).join("  ")}`));
    for (const { item, cells } of rows) {
      const [status, ...rest] = pad(cells);
      lines.push(`  ${colorStatus(item.status, status!)}  ${rest.join("  ")}`);
    }
  }

  const summary = summarizeTimeline(plan);
  const parts = (["changed", "removed", "renamed", "unavailable", "added", "unchanged"] as const)
    .filter((status) => summary[status] > 0)
    .map((status) => `${summary[status]} ${status}`);
  lines.push("");
  lines.push(pc.dim(`  ${parts.length > 0 ? parts.join(" · ") : "No secrets"}`));

  const restorable = plan.items.filter((item) => item.restorable).map((item) => item.key);
  if (!plan.canRestore) {
    lines.push(pc.dim("  Read-only: only the project owner can restore secrets."));
  } else if (restorable.length > 0) {
    lines.push(pc.dim("  Restore a reviewed selection with:"));
    lines.push(pc.dim(`  ${restoreCommand(plan, restorable)}`));
  }
  if (summary.unavailable > 0) {
    lines.push(
      pc.dim(
        "  Unavailable secrets can only be restored from a version you pick: --restore KEY@<version> (see relic history KEY).",
      ),
    );
  }
  lines.push(
    pc.dim(`  Values are never shown. History keeps the last ${plan.retentionLimit} versions.`),
  );
  lines.push("");
  return lines;
}

function versionJson(version: TimelineVersion) {
  return { ...version, replacedAt: new Date(version.replacedAt).toISOString() };
}

export function buildTimelineJson(plan: TimelinePlan) {
  return {
    projectId: plan.projectId,
    environment: plan.environmentName,
    folder: plan.folderName,
    at: new Date(plan.at).toISOString(),
    generatedAt: new Date(plan.generatedAt).toISOString(),
    retentionLimit: plan.retentionLimit,
    historyPurgedAt:
      plan.historyPurgedAt === null ? null : new Date(plan.historyPurgedAt).toISOString(),
    canRestore: plan.canRestore,
    summary: summarizeTimeline(plan),
    secrets: plan.items.map((item) => ({
      key: item.key,
      keyAtTarget: item.keyAtTarget,
      status: item.status,
      isDeleted: item.isDeleted,
      scope: item.scope,
      valueType: item.valueType,
      changes: item.changes,
      restorable: item.restorable,
      blockedReason: item.blockedReason,
      unavailableReason: item.unavailableReason,
      target: item.target ? versionJson(item.target) : null,
      versionHints: item.versionHints.map(versionJson),
    })),
  };
}

function toSelection(item: TimelineItem, version: number, explicit: boolean): TimelineSelection {
  return {
    secretId: item.secretId,
    key: item.key,
    version,
    revision: item.revision,
    explicit,
    wasDeleted: item.isDeleted,
  };
}

function selectAtTarget(plan: TimelinePlan, key: string, when: string): TimelineSelection {
  const candidate = plan.items.find(
    (item) => item.keyAtTarget === key && (item.status === "changed" || item.status === "removed"),
  );
  if (candidate) {
    if (!candidate.restorable || !candidate.target) {
      throw new TimelineInputError(`Cannot restore ${key}: ${blockedNote(candidate)}.`);
    }
    return toSelection(candidate, candidate.target.version, false);
  }

  const related = plan.items.filter((item) => item.key === key || item.keyAtTarget === key);
  const unavailable = related.find((item) => item.status === "unavailable");
  if (unavailable) {
    throw new TimelineInputError(
      `The state of ${key} at ${when} is unavailable: ${blockedNote(unavailable)}. Pick a version explicitly with --restore ${key}@<version> (${retainedVersionsNote(unavailable)}).`,
    );
  }
  const other = related[0];
  if (other?.status === "unchanged") {
    throw new TimelineInputError(`${key} is unchanged since ${when}; nothing to restore.`);
  }
  if (other) throw new TimelineInputError(`Cannot restore ${key}: ${blockedNote(other)}.`);
  throw new TimelineInputError(`${key} is not in ${locationLabel(plan)} at ${when}.`);
}

function selectExplicit(
  plan: TimelinePlan,
  key: string,
  version: number,
  when: string,
): TimelineSelection {
  const candidates = plan.items.filter((item) => item.key === key && item.status === "unavailable");
  const live = candidates.filter((item) => !item.isDeleted);
  const item = live.length === 1 ? live[0] : candidates.length === 1 ? candidates[0] : undefined;

  if (!item) {
    if (candidates.length > 1) {
      throw new TimelineInputError(
        `${key} matches several deleted secrets; restore it with relic rollback instead.`,
      );
    }
    if (plan.items.some((i) => i.key === key || i.keyAtTarget === key)) {
      throw new TimelineInputError(
        `The state of ${key} at ${when} is known; restore it as ${key} without @v${version}. Explicit versions are only for secrets whose state is unavailable.`,
      );
    }
    throw new TimelineInputError(`${key} is not in ${locationLabel(plan)}.`);
  }

  const hint = item.versionHints.find((h) => h.version === version);
  if (hint && !hint.restorable) {
    throw new TimelineInputError(
      `Cannot restore ${key}@v${version}: it was renamed, uses a retired key, changes scope or its name is taken.`,
    );
  }
  return toSelection(item, version, true);
}

/** Maps reviewed names to exact plan rows; anything ambiguous or unsafe is refused, not guessed. */
export function resolveRestoreSelection(
  plan: TimelinePlan,
  requests: RestoreRequest[],
): TimelineSelection[] {
  if (!plan.canRestore) {
    throw new TimelineInputError(
      "Only the project owner can restore secrets. This project is shared with you as read-only.",
    );
  }
  const when = new Date(plan.at).toISOString();
  return requests.map((request) =>
    request.version === null
      ? selectAtTarget(plan, request.key, when)
      : selectExplicit(plan, request.key, request.version, when),
  );
}

export function formatRestoreReview(plan: TimelinePlan, selections: TimelineSelection[]): string[] {
  const width = Math.max(...selections.map((selection) => selection.key.length));
  return [
    "",
    `  ${pc.bold(`Restore in ${locationLabel(plan)}`)} ${pc.dim(`to the state at ${new Date(plan.at).toISOString()}`)}`,
    "",
    ...selections.map((selection) => {
      const action = selection.explicit
        ? pc.yellow("explicit version; not proven to be the value at that time")
        : selection.wasDeleted
          ? "recreate the deleted secret"
          : "replace the current value";
      return `    ${selection.key.padEnd(width)}  v${selection.version}  ${action}`;
    }),
    "",
    pc.dim("  All selected secrets are restored together, or none are."),
    "",
  ];
}

export function createTimelineApi(withClient: WithClient) {
  return {
    async plan(args: {
      projectId: string;
      environmentName: string;
      folderName?: string;
      at: number;
    }): Promise<TimelinePlan> {
      return await withClient((client) =>
        client.query(api.timeline.getTimelinePlan, {
          ...args,
          projectId: args.projectId as Id<"project">,
        }),
      );
    },

    async restore(
      plan: TimelinePlan,
      selections: TimelineSelection[],
    ): Promise<TimelineRestored[]> {
      const result = await withClient((client) =>
        client.mutation(api.timeline.restoreTimelineSelection, {
          projectId: plan.projectId as Id<"project">,
          environmentId: plan.environmentId as Id<"environment">,
          folderId: plan.folderId ? (plan.folderId as Id<"folder">) : undefined,
          at: plan.at,
          expectedKeyVersion: plan.keyVersion,
          selections: selections.map((selection) => ({
            secretId: selection.secretId as Id<"secret">,
            version: selection.version,
            revision: selection.revision,
            explicit: selection.explicit,
          })),
        }),
      );
      return result.restored.map((entry) => ({ ...entry, secretId: String(entry.secretId) }));
    },
  };
}

export type TimelineApi = ReturnType<typeof createTimelineApi>;
