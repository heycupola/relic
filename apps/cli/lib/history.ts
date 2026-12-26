import pc from "picocolors";
import type { SecretHistory } from "./api";
import { formatTable, truncate } from "./ui";

export const MASKED_VALUE = "********";
const MAX_VALUE_LENGTH = 48;

export interface HistoryRow {
  version: number | null;
  current: boolean;
  changeType: "current" | "deleted" | "updated" | "restored";
  changedAt: number;
  changedBy: string;
  key: string;
  encryptedValue: string | null;
}

export function buildHistoryRows(history: SecretHistory): HistoryRow[] {
  const rows: HistoryRow[] = [];

  if (!history.secret.isDeleted) {
    rows.push({
      version: history.secret.currentVersion,
      current: true,
      changeType: "current",
      changedAt: history.secret.updatedAt,
      changedBy: history.secret.updatedByEmail ?? history.secret.updatedBy,
      key: history.secret.key,
      encryptedValue: history.secret.encryptedValue,
    });
  }

  for (const entry of history.versions) {
    rows.push({
      version: entry.version,
      current: false,
      changeType: entry.changeType,
      changedAt: entry.changedAt,
      changedBy: entry.changedByEmail ?? entry.changedBy,
      key: entry.key,
      encryptedValue: entry.encryptedValue,
    });
  }

  return rows;
}

export function parseVersion(input: string): number | null {
  const match = /^v?(\d+)$/i.exec(input.trim());
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isSafeInteger(version) && version > 0 ? version : null;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 30) return new Date(timestamp).toISOString().slice(0, 10);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return "just now";
}

/**
 * A value as one cell. It is counted in characters whatever the terminal, so the same value is
 * always cut at the same place, and a line break is drawn as a mark: a cell holds one line.
 */
function cutValue(value: string): string {
  const line = value.replace(/\r?\n/g, "↵");
  return line.length > MAX_VALUE_LENGTH ? `${line.slice(0, MAX_VALUE_LENGTH - 1)}…` : line;
}

/** With `only`, a reveal covers that one version and the others stay as they are without it. */
function isRevealed(
  row: HistoryRow,
  values: Map<number, string> | null,
  only: number | undefined,
): row is HistoryRow & { version: number } {
  return values !== null && row.version !== null && (only === undefined || row.version === only);
}

export function renderHistoryTable(
  rows: HistoryRow[],
  values: Map<number, string> | null,
  now = Date.now(),
  only?: number,
): string[] {
  return formatTable(
    [
      { header: "VERSION" },
      { header: "CHANGE" },
      { header: "WHEN", style: pc.dim },
      { header: "BY", style: pc.dim },
      // A value that stays hidden is secondary. A revealed one is what the person asked for.
      { header: "VALUE", style: values ? undefined : pc.dim },
    ],
    rows.map((row) => [
      row.version === null ? "-" : `v${row.version}`,
      row.changeType,
      formatRelativeTime(row.changedAt, now),
      truncate(row.changedBy, 32),
      isRevealed(row, values, only)
        ? cutValue(values?.get(row.version) ?? "")
        : row.encryptedValue
          ? MASKED_VALUE
          : "-",
    ]),
  );
}

export function toHistoryJson(
  history: SecretHistory,
  rows: HistoryRow[],
  values: Map<number, string> | null,
  location: { environment: string; folder?: string },
  only?: number,
) {
  return {
    key: history.secret.key,
    environment: location.environment,
    folder: location.folder ?? null,
    isDeleted: history.secret.isDeleted,
    retentionLimit: history.retentionLimit,
    versions: rows.map((row) => ({
      version: row.version,
      current: row.current,
      changeType: row.changeType,
      changedAt: new Date(row.changedAt).toISOString(),
      changedBy: row.changedBy,
      ...(isRevealed(row, values, only) ? { value: values?.get(row.version) ?? null } : {}),
    })),
  };
}
