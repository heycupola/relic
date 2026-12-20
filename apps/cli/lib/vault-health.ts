import { X509Certificate } from "node:crypto";
import {
  EXPIRES_AT_FIELD,
  parseVaultTimestamp,
  supportsExpiry,
  type VaultKind,
} from "./vault-model";
import type { VaultRecord } from "./vault-store";

export type VaultHealthStatus = "overdue" | "due_soon" | "unknown" | "ok";
export type VaultExpirySource = "explicit" | "certificate";

/** Metadata only: never field values, usernames, URLs, hashes or certificate contents. */
export interface VaultHealthItem {
  id: string;
  name: string;
  kind: VaultKind;
  status: VaultHealthStatus;
  expiresAt: string | null;
  expirySource: VaultExpirySource | null;
  certificateUnreadable: boolean;
  linkCount: number;
}

export interface VaultHealthReport {
  checkedAt: string;
  withinDays: number;
  counts: Record<VaultHealthStatus, number> & { total: number };
  items: VaultHealthItem[];
}

export const DEFAULT_HEALTH_WITHIN_DAYS = 30;
export const MAX_HEALTH_WITHIN_DAYS = 3650;
const DAY_MS = 86_400_000;
const MAX_CERTIFICATES = 32;
const CERTIFICATE_FIELDS = ["certificate", "chain"] as const;
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;
const STATUS_ORDER: readonly VaultHealthStatus[] = ["overdue", "due_soon", "unknown", "ok"];

function notAfter(pem: string): number | undefined {
  try {
    const cert = new X509Certificate(pem);
    const time = cert.validToDate?.getTime() ?? Date.parse(cert.validTo);
    return Number.isFinite(time) ? time : undefined;
  } catch {
    // Parser errors are discarded so certificate contents can never reach output.
    return undefined;
  }
}

/**
 * Earliest `notAfter` across the leaf and chain PEM blocks. A malformed or
 * truncated chain must not leave a later leaf expiry looking healthy.
 */
export function certificateExpiry(fields: Record<string, string>): {
  expiresAt?: number;
  unreadable: boolean;
} {
  let earliest: number | undefined;
  let unreadable = false;
  let seen = 0;
  for (const field of CERTIFICATE_FIELDS) {
    const value = fields[field];
    if (value === undefined) continue;
    const blocks = value.match(PEM_CERTIFICATE) ?? [];
    if (blocks.length === 0 || value.replace(PEM_CERTIFICATE, "").trim().length > 0)
      unreadable = true;
    for (const block of blocks) {
      if (++seen > MAX_CERTIFICATES) return { expiresAt: earliest, unreadable: true };
      const time = notAfter(block);
      if (time === undefined) unreadable = true;
      else if (earliest === undefined || time < earliest) earliest = time;
    }
  }
  return { expiresAt: earliest, unreadable };
}

function explicitExpiry(fields: Record<string, string>): number | undefined {
  const value = fields[EXPIRES_AT_FIELD];
  if (value === undefined) return undefined;
  try {
    return parseVaultTimestamp(value);
  } catch {
    return undefined;
  }
}

function classify(
  expiresAt: number | undefined,
  now: number,
  withinDays: number,
): VaultHealthStatus {
  if (expiresAt === undefined) return "unknown";
  if (expiresAt <= now) return "overdue";
  if (expiresAt <= now + withinDays * DAY_MS) return "due_soon";
  return "ok";
}

/**
 * Status comes only from `expires_at` and certificate validity. `updatedAt` also moves on
 * link edits, so it is never treated as a rotation date.
 */
export function assessVaultItem(
  item: VaultRecord,
  now: number,
  withinDays: number,
): VaultHealthItem {
  const explicit = explicitExpiry(item.fields);
  const certificate =
    item.kind === "certificate" ? certificateExpiry(item.fields) : { unreadable: false };

  let expiresAt = explicit;
  let source: VaultExpirySource | null = explicit === undefined ? null : "explicit";
  if (
    certificate.expiresAt !== undefined &&
    (expiresAt === undefined || certificate.expiresAt < expiresAt)
  ) {
    expiresAt = certificate.expiresAt;
    source = "certificate";
  }

  let status = classify(expiresAt, now, withinDays);
  // An unreadable block may expire sooner than anything we could read.
  if (certificate.unreadable && status === "ok") status = "unknown";

  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    status,
    expiresAt: expiresAt === undefined ? null : new Date(expiresAt).toISOString(),
    expirySource: source,
    certificateUnreadable: certificate.unreadable,
    linkCount: item.links.length,
  };
}

export function buildVaultHealthReport(
  items: readonly VaultRecord[],
  now: number,
  withinDays: number,
): VaultHealthReport {
  const assessed = items
    .filter((item) => supportsExpiry(item.kind))
    .map((item) => assessVaultItem(item, now, withinDays))
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        (a.expiresAt ?? "").localeCompare(b.expiresAt ?? "") ||
        a.name.localeCompare(b.name),
    );
  const counts = { total: assessed.length, overdue: 0, due_soon: 0, unknown: 0, ok: 0 };
  for (const item of assessed) counts[item.status]++;
  return {
    checkedAt: new Date(now).toISOString(),
    withinDays,
    counts,
    items: assessed,
  };
}
