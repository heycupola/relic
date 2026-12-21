import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const MIN_GRANT_DURATION_MS = 5 * MINUTE_MS;
export const MAX_GRANT_DURATION_MS = 24 * HOUR_MS;
export const DEFAULT_GRANT_DURATION_MS = HOUR_MS;
export const DEFAULT_BREAK_GLASS_DURATION_MS = 30 * MINUTE_MS;
export const MAX_BREAK_GLASS_DURATION_MS = 4 * HOUR_MS;
/** Tolerated client clock skew when an owner proposes an expiry; the stored expiry never exceeds the cap. */
export const GRANT_EXPIRY_SKEW_MS = 2 * MINUTE_MS;
export const PENDING_REQUEST_TTL_MS = 7 * DAY_MS;

export const MAX_REQUEST_KEYS = 50;
export const MAX_REQUEST_REASON_LENGTH = 200;
export const MAX_LOCATION_NAME_LENGTH = 64;
export const MAX_GRANT_PAYLOAD_LENGTH = 262_144;

export const MAX_PENDING_REQUESTS_PER_REQUESTER = 10;
export const MAX_PENDING_REQUESTS_PER_PROJECT = 50;
export const MAX_REQUESTS_PER_REQUESTER_PER_DAY = 20;
export const ACCESS_REQUEST_LIST_LIMIT = 50;
/** Upper bound on the summary JSON a list returns. */
export const ACCESS_REQUEST_LIST_BYTES = 256 * 1024;
/** Each grant row can hold up to MAX_GRANT_PAYLOAD_LENGTH, so purge pages stay small. */
export const GRANT_PURGE_BATCH_SIZE = 16;

const SECRET_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/;
// Control and format characters (including bidi overrides) could rewrite what a reviewer sees.
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}]/u;

// Names that change how the child process loads code or finds programs, plus the runner's own
// baseline variables. A grant can never set them, even if the server or a payload asks to.
const RESERVED_GRANT_NAMES = new Set<string>([
  "PATH",
  "PATHEXT",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TZ",
  "PWD",
  "OLDPWD",
  "IFS",
  "CDPATH",
  "SHELLOPTS",
  "BASHOPTS",
  "ENV",
  "BASH_ENV",
  "PS4",
  "PROMPT_COMMAND",
  "COMSPEC",
  "SYSTEMROOT",
  "NODE_OPTIONS",
  "NODE_PATH",
  "BUN_OPTIONS",
  "PYTHONPATH",
  "PYTHONHOME",
  "PYTHONSTARTUP",
  "PERL5LIB",
  "PERL5OPT",
  "PERLLIB",
  "RUBYLIB",
  "RUBYOPT",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "CLASSPATH",
  "GIT_SSH",
  "GIT_SSH_COMMAND",
  "GIT_EXEC_PATH",
  "GIT_ASKPASS",
  "SSH_ASKPASS",
  "SSH_AUTH_SOCK",
  "__PROTO__",
  "CONSTRUCTOR",
  "PROTOTYPE",
]);
const RESERVED_GRANT_PREFIXES = ["LD_", "DYLD_", "BASH_FUNC_", "RELIC_", "_RELIC_"];

export const accessRequestStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("denied"),
  v.literal("revoked"),
  v.literal("cancelled"),
  v.literal("invalidated"),
);

export type AccessRequestStatus = Infer<typeof accessRequestStatusValidator>;
/** `expired` is derived from the clock and never stored. */
export type EffectiveAccessRequestStatus = AccessRequestStatus | "expired";

/**
 * `secrets` is the original sealed snapshot grant. `protected_read` authorizes a project
 * member to read ciphertext from a protected environment while the grant is active; the
 * server releases nothing for a protected environment without one.
 */
export const accessRequestKindValidator = v.union(
  v.literal("secrets"),
  v.literal("protected_read"),
);

export type AccessRequestKind = Infer<typeof accessRequestKindValidator>;

export const accessViaValidator = v.union(v.literal("approval"), v.literal("break_glass"));

export type AccessVia = Infer<typeof accessViaValidator>;

export const accessRequestEndReasonValidator = v.union(
  v.literal("revoked_by_owner"),
  v.literal("withdrawn"),
  v.literal("recipient_key_changed"),
  v.literal("project_key_rotated"),
  v.literal("source_changed"),
);

export type AccessRequestEndReason = Infer<typeof accessRequestEndReasonValidator>;

export const accessRequestEventValidator = v.object({
  type: v.union(
    v.literal("requested"),
    v.literal("approved"),
    v.literal("denied"),
    v.literal("revoked"),
    v.literal("cancelled"),
    v.literal("invalidated"),
    v.literal("break_glass"),
  ),
  actorId: v.string(),
  at: v.number(),
});

/**
 * A request for a scoped, time-bound snapshot of named secrets. It is not a project membership:
 * the grant holds the selected values encrypted with a fresh key wrapped for the requester's
 * public key, never the project key. Names typed by the requester are resolved only by the owner,
 * and only when they name an environment or folder exactly (case aside).
 *
 * Ciphertext lives in `accessGrant`, one row per approved request, so request metadata stays small
 * for lists and quotas, and expired grants can be dropped through an index.
 */
export const accessRequestTables = {
  accessRequest: defineTable({
    projectId: v.id("project"),
    ownerId: v.string(),
    requesterId: v.string(),
    /** SHA-256 of the requester's public key (SPKI) when the request was filed. */
    recipientKeyFingerprint: v.string(),
    environmentName: v.string(),
    folderName: v.optional(v.string()),
    keys: v.array(v.string()),
    /** Absent on rows written before protected environments; treated as `secrets`. */
    kind: v.optional(accessRequestKindValidator),
    /** True when the grant covers every key in the location, including keys added later. */
    allKeys: v.optional(v.boolean()),
    /** The member who approved a protected read, or the requester for a break-glass override. */
    approvedBy: v.optional(v.string()),
    via: v.optional(accessViaValidator),
    reason: v.optional(v.string()),
    requestedDurationMs: v.number(),
    status: accessRequestStatusValidator,
    pendingUntil: v.number(),
    environmentId: v.optional(v.id("environment")),
    folderId: v.optional(v.id("folder")),
    projectKeyVersion: v.optional(v.number()),
    sourceFingerprint: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    /** `pendingUntil` while pending, `expiresAt` once approved; indexed with `status`. */
    openUntil: v.optional(v.number()),
    endReason: v.optional(accessRequestEndReasonValidator),
    events: v.array(accessRequestEventValidator),
    fetchCount: v.number(),
    lastFetchedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_requester", ["requesterId"])
    .index("by_owner", ["ownerId"])
    .index("by_project_open", ["projectId", "status", "openUntil"])
    .index("by_requester_open", ["requesterId", "status", "openUntil"])
    .index("by_owner_open", ["ownerId", "status", "openUntil"]),
  accessGrant: defineTable({
    requestId: v.id("accessRequest"),
    wrappedKey: v.string(),
    payload: v.string(),
    expiresAt: v.number(),
  })
    .index("by_request", ["requestId"])
    .index("by_expiresAt", ["expiresAt"]),
};

export function isReservedGrantKey(key: string): boolean {
  const upper = key.toUpperCase();
  return (
    RESERVED_GRANT_NAMES.has(upper) ||
    RESERVED_GRANT_PREFIXES.some((prefix) => upper.startsWith(prefix))
  );
}

/**
 * A protected read either covers every key in its location (`allKeys`) or an explicit list.
 * Choosing both is ambiguous, so refuse it rather than silently ignoring one.
 */
export function validateRequestSelection(keys: readonly string[], allKeys: boolean): string | null {
  if (allKeys) {
    return keys.length === 0 ? null : "Choose either every key or an explicit key list, not both";
  }
  return validateRequestKeys(keys);
}

/** Returns an error message, or null when `keys` is a non-empty, unique, bounded list of names. */
export function validateRequestKeys(keys: readonly string[]): string | null {
  if (keys.length === 0) return "Select at least one key";
  if (keys.length > MAX_REQUEST_KEYS) return `Select at most ${MAX_REQUEST_KEYS} keys`;
  const seen = new Set<string>();
  for (const key of keys) {
    if (!SECRET_KEY_PATTERN.test(key)) return "Keys must be explicit secret names (no wildcards)";
    if (isReservedGrantKey(key)) return `${key} is reserved and cannot be granted`;
    const normalized = key.toUpperCase();
    if (seen.has(normalized)) return "Each key can only be selected once";
    seen.add(normalized);
  }
  return null;
}

/** Returns an error message, or null for a non-empty environment or folder name. */
export function validateLocationName(name: string, label: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return `${label} name is required`;
  if (trimmed.length > MAX_LOCATION_NAME_LENGTH) {
    return `${label} name must be at most ${MAX_LOCATION_NAME_LENGTH} characters`;
  }
  if (UNSAFE_TEXT.test(trimmed)) return `${label} name contains unsupported characters`;
  return null;
}

export function validateRequestReason(reason: string): string | null {
  if (reason.length > MAX_REQUEST_REASON_LENGTH) {
    return `Reason must be at most ${MAX_REQUEST_REASON_LENGTH} characters`;
  }
  if (UNSAFE_TEXT.test(reason)) return "Reason contains unsupported characters";
  return null;
}

export function isValidGrantDuration(durationMs: number): boolean {
  return (
    Number.isSafeInteger(durationMs) &&
    durationMs >= MIN_GRANT_DURATION_MS &&
    durationMs <= MAX_GRANT_DURATION_MS
  );
}

export function isValidBreakGlassDuration(durationMs: number): boolean {
  return (
    Number.isSafeInteger(durationMs) &&
    durationMs >= MIN_GRANT_DURATION_MS &&
    durationMs <= MAX_BREAK_GLASS_DURATION_MS
  );
}

/** A break-glass override needs a real written reason, not just whitespace. */
export function validateOverrideReason(reason: string): string | null {
  const trimmed = reason.trim();
  if (trimmed.length === 0) return "A written reason is required for a break-glass override";
  return validateRequestReason(trimmed);
}

export function isKeyFingerprint(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/** Hex SHA-256 of the DER bytes behind a base64 SPKI public key, as produced by @repo/crypto. */
export async function fingerprintPublicKey(publicKey: string): Promise<string> {
  const binary = atob(publicKey);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
  const digest = await crypto.subtle.digest("SHA-256", der);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
