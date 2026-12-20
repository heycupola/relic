import { defineTable } from "convex/server";
import { v } from "convex/values";
import { isReservedGrantKey } from "./accessRequestSchema";

const HOUR_MS = 60 * 60 * 1000;

export const PREVIEW_SOURCE_ENVIRONMENT_SLUGS = ["dev", "development", "local"] as const;
export const MIN_PREVIEW_TTL_MS = 5 * 60 * 1000;
export const MAX_PREVIEW_TTL_MS = 7 * 24 * HOUR_MS;
export const MAX_PREVIEW_KEYS = 50;
export const MAX_PREVIEWS_PER_PROJECT = 10;
export const MAX_PREVIEWS_PER_OWNER = 25;
export const PREVIEW_CLEANUP_BATCH_SIZE = 100;

const PREVIEW_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$|^[a-z0-9]$/;
const SECRET_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/;
const RESERVED_PREVIEW_NAMES = new Set<string>([
  ...PREVIEW_SOURCE_ENVIRONMENT_SLUGS,
  "prod",
  "production",
  "staging",
  "stage",
  "test",
  "ci",
]);

export const previewSecretRefValidator = v.object({
  secretId: v.id("secret"),
  key: v.string(),
});

/**
 * An owner-private, expiring allowlist of live development secrets. Holds only stable source IDs
 * and the names they had when selected; values are always read from the live `secret` rows.
 */
export const previewTables = {
  preview: defineTable({
    projectId: v.id("project"),
    ownerId: v.string(),
    name: v.string(),
    sourceEnvironmentId: v.id("environment"),
    sourceEnvironmentSlug: v.string(),
    sourceFolderId: v.optional(v.id("folder")),
    sourceFolderSlug: v.optional(v.string()),
    secrets: v.array(previewSecretRefValidator),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_owner_name", ["projectId", "ownerId", "name"])
    .index("by_owner", ["ownerId"])
    .index("by_expiresAt", ["expiresAt"]),
};

export function isPreviewSourceEnvironment(slug: string): boolean {
  return (PREVIEW_SOURCE_ENVIRONMENT_SLUGS as readonly string[]).includes(slug);
}

/** Returns an error message, or null when the name is a valid, unreserved preview name. */
export function validatePreviewName(name: string): string | null {
  if (!PREVIEW_NAME_PATTERN.test(name)) {
    return "Preview names use 1-40 lowercase letters, digits and inner hyphens";
  }
  if (RESERVED_PREVIEW_NAMES.has(name)) {
    return `"${name}" is reserved and cannot be used as a preview name`;
  }
  return null;
}

/** Returns an error message, or null when the selection is a non-empty, unique, bounded key list. */
export function validatePreviewKeys(keys: string[]): string | null {
  if (keys.length === 0) return "Select at least one key";
  if (keys.length > MAX_PREVIEW_KEYS) return `Select at most ${MAX_PREVIEW_KEYS} keys`;
  const seen = new Set<string>();
  for (const key of keys) {
    if (!SECRET_KEY_PATTERN.test(key)) return "Keys must be explicit secret names (no wildcards)";
    if (isReservedGrantKey(key)) return "Reserved runtime variables cannot be previewed";
    const normalized = key.toUpperCase();
    if (seen.has(normalized)) return "Each key can only be selected once";
    seen.add(normalized);
  }
  return null;
}

export function isValidPreviewTtl(ttlMs: number): boolean {
  return Number.isInteger(ttlMs) && ttlMs >= MIN_PREVIEW_TTL_MS && ttlMs <= MAX_PREVIEW_TTL_MS;
}
