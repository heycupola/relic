import { api, type Id } from "@repo/backend";
import {
  fingerprintPublicKey,
  isValidBreakGlassDuration,
  isValidGrantDuration,
  MAX_BREAK_GLASS_DURATION_MS,
  MAX_GRANT_DURATION_MS,
  MAX_GRANT_PAYLOAD_LENGTH,
  MIN_GRANT_DURATION_MS,
  validateLocationName,
  validateOverrideReason,
  validateRequestKeys,
  validateRequestReason,
  validateRequestSelection,
} from "@repo/backend/convex/lib/accessRequestSchema";
import {
  decryptSecret,
  decryptWithAES,
  encryptWithAES,
  generateAESKey,
  importPublicKey,
  unwrapAESKeyWithRSA,
  wrapAESKeyWithRSA,
} from "@repo/crypto";
import type { ConvexHttpClient } from "convex/browser";

export { toTerminalText } from "./ui";
export { fingerprintPublicKey };

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export const GRANT_PAYLOAD_VERSION = 1;
export const GRANT_PAYLOAD_KIND = "relic.access-grant";

export class AccessRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AccessRequestError";
  }
}

export type AccessStatus =
  | "pending"
  | "approved"
  | "denied"
  | "revoked"
  | "cancelled"
  | "invalidated"
  | "expired";

export type AccessRequestKind = "secrets" | "protected_read";
export type AccessVia = "approval" | "break_glass";

export interface AccessRequestSummary {
  id: string;
  projectId: string;
  environment: string;
  folder: string | null;
  /** Absent from an older server. Null while a `secrets` request isn't approved. */
  environmentId?: string | null;
  folderId?: string | null;
  keys: string[];
  kind?: AccessRequestKind;
  allKeys?: boolean;
  approvedBy?: string | null;
  via?: AccessVia | null;
  reason: string | null;
  status: AccessStatus;
  endReason: string | null;
  requestedDurationMs: number;
  recipientKeyFingerprint: string;
  createdAt: number;
  pendingUntil: number;
  expiresAt: number | null;
  fetchCount: number;
  lastFetchedAt: number | null;
}

export interface IncomingAccessRequest extends AccessRequestSummary {
  projectName: string;
  requester: { id: string; email: string | null; emailVerified: boolean; name: string | null };
}

/** The environment and folder the owner's project actually has, not the requester's text. */
export interface CanonicalSource {
  environmentId: string | null;
  environmentName: string | null;
  folderId: string | null;
  folderName: string | null;
}

export interface AccessReview {
  request: IncomingAccessRequest;
  requesterPublicKey: string | null;
  requesterKeyMatches: boolean;
  projectKeyVersion: number;
  ownerCanApprove: boolean;
  source: CanonicalSource & { ready: boolean; problem: string | null; missingKeys: string[] };
}

export interface ApprovalSource {
  requestId: string;
  projectId: string;
  requesterId: string;
  recipientKeyFingerprint: string;
  environmentId: string;
  environmentName: string;
  folderId: string | null;
  folderName: string | null;
  projectKeyVersion: number;
  sourceFingerprint: string;
  encryptedProjectKey: string;
  secrets: Array<{ key: string; encryptedValue: string }>;
}

export interface ApprovalSubmission {
  requestId: string;
  environmentId: string;
  folderId?: string;
  projectKeyVersion: number;
  sourceFingerprint: string;
  recipientKeyFingerprint: string;
  expiresAt: number;
  wrappedKey: string;
  payload: string;
}

export interface AccessGrant {
  id: string;
  projectId: string;
  environmentId: string;
  folderId: string | null;
  environment: string;
  folder: string | null;
  keys: string[];
  requesterId: string;
  approverId: string;
  recipientKeyFingerprint: string;
  projectKeyVersion: number;
  expiresAt: number;
  wrappedKey: string;
  payload: string;
}

export type FetchGrantResult =
  | { ok: true; grant: AccessGrant }
  | { ok: false; code: string; message: string; requestClosed?: true };

export interface AccessRequestInput {
  projectId: string;
  environment: string;
  folder?: string;
  keys: string[];
  allKeys?: boolean;
  durationMs?: number;
  reason?: string;
}

export interface AccessOverrideInput {
  projectId: string;
  environment: string;
  folder?: string;
  keys: string[];
  allKeys?: boolean;
  durationMs?: number;
  reason: string;
  /** The confirmed location, so the server refuses names that now mean another one. */
  environmentId?: string;
  folderId?: string;
}

export interface AccessRequestApi {
  create(input: AccessRequestInput): Promise<AccessRequestSummary>;
  createOverride(input: AccessOverrideInput): Promise<AccessRequestSummary>;
  listMine(includeClosed: boolean): Promise<AccessRequestSummary[]>;
  listForOwner(args: {
    projectId?: string;
    includeClosed: boolean;
  }): Promise<IncomingAccessRequest[]>;
  getForReview(requestId: string): Promise<AccessReview>;
  getApprovalSource(requestId: string): Promise<ApprovalSource>;
  approve(submission: ApprovalSubmission): Promise<{ expiresAt: number }>;
  /** `reviewed` is the location the approver saw, so the server refuses any other. */
  approveProtectedRead(
    requestId: string,
    expiresAt: number,
    reviewed: { environmentId: string; folderId: string | null },
  ): Promise<{ expiresAt: number }>;
  deny(requestId: string): Promise<{ status: "denied" }>;
  revoke(requestId: string): Promise<{ status: "denied" | "revoked" | "cancelled" }>;
  fetchGrant(requestId: string): Promise<FetchGrantResult>;
}

export interface ClientProvider {
  withClient<T>(fn: (client: ConvexHttpClient) => Promise<T>): Promise<T>;
}

export function createAccessRequestApi(provider: ClientProvider): AccessRequestApi {
  const functions = api.accessRequest;
  return {
    create: (input) => provider.withClient((client) => client.mutation(functions.create, input)),
    createOverride: (input) =>
      provider.withClient((client) =>
        client.mutation(functions.createOverride, {
          ...input,
          environmentId: input.environmentId as Id<"environment"> | undefined,
          folderId: input.folderId as Id<"folder"> | undefined,
        }),
      ),
    listMine: (includeClosed) =>
      provider.withClient((client) => client.query(functions.listMine, { includeClosed })),
    listForOwner: (args) =>
      provider.withClient((client) => client.query(functions.listForOwner, args)),
    getForReview: (requestId) =>
      provider.withClient((client) => client.query(functions.getForReview, { requestId })),
    getApprovalSource: (requestId) =>
      provider.withClient((client) => client.mutation(functions.getApprovalSource, { requestId })),
    approve: (submission) =>
      provider.withClient((client) =>
        client.mutation(functions.approve, {
          ...submission,
          environmentId: submission.environmentId as Id<"environment">,
          folderId: submission.folderId as Id<"folder"> | undefined,
        }),
      ),
    approveProtectedRead: (requestId, expiresAt, reviewed) =>
      provider.withClient((client) =>
        client.mutation(functions.approveProtectedRead, {
          requestId,
          expiresAt,
          environmentId: reviewed.environmentId as Id<"environment">,
          folderId: (reviewed.folderId ?? undefined) as Id<"folder"> | undefined,
        }),
      ),
    deny: (requestId) =>
      provider.withClient((client) => client.mutation(functions.deny, { requestId })),
    revoke: (requestId) =>
      provider.withClient((client) => client.mutation(functions.revoke, { requestId })),
    fetchGrant: (requestId) =>
      provider.withClient((client) => client.mutation(functions.fetchGrant, { requestId })),
  };
}

/** Splits `--keys A,B`; the result is sorted, so it matches what the server stores. */
export function parseKeyList(input: string): string[] {
  const keys = input
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
  const error = validateRequestKeys(keys);
  if (error) throw new AccessRequestError(`--keys: ${error}`);
  return [...keys].sort();
}

const DURATION_PATTERN = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?$/i;

/** Parses `30m`, `2h` or `1h30m`; undefined means "use the default". */
export function parseDuration(input: string | undefined): number | undefined {
  if (input === undefined) return undefined;
  const match = DURATION_PATTERN.exec(input.trim());
  const ms =
    match && (match[1] || match[2])
      ? Number(match[1] ?? 0) * HOUR_MS + Number(match[2] ?? 0) * MINUTE_MS
      : Number.NaN;
  if (!isValidGrantDuration(ms)) {
    throw new AccessRequestError(
      `--duration must be between ${formatDuration(MIN_GRANT_DURATION_MS)} and ${formatDuration(MAX_GRANT_DURATION_MS)}, e.g. 30m or 2h`,
    );
  }
  return ms;
}

export function parseOverrideDuration(input: string | undefined): number | undefined {
  if (input === undefined) return undefined;
  const match = DURATION_PATTERN.exec(input.trim());
  const ms =
    match && (match[1] || match[2])
      ? Number(match[1] ?? 0) * HOUR_MS + Number(match[2] ?? 0) * MINUTE_MS
      : Number.NaN;
  if (!isValidBreakGlassDuration(ms)) {
    throw new AccessRequestError(
      `--duration must be between ${formatDuration(MIN_GRANT_DURATION_MS)} and ${formatDuration(MAX_BREAK_GLASS_DURATION_MS)}, e.g. 30m or 2h`,
    );
  }
  return ms;
}

export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE_MS));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** `ab12cd...` as `AB12 CD34 ...`; `groups` keeps only the leading groups for compact lists. */
export function formatFingerprint(fingerprint: string, groups?: number): string {
  const all = fingerprint.toUpperCase().match(/.{1,4}/g) ?? [];
  return (groups === undefined ? all : all.slice(0, groups)).join(" ");
}

export function validateRequestInput(input: AccessRequestInput): void {
  const allKeys = input.allKeys === true;
  const errors = [
    validateLocationName(input.environment, "Environment"),
    input.folder === undefined ? null : validateLocationName(input.folder, "Folder"),
    validateRequestSelection(input.keys, allKeys),
    input.durationMs === undefined || isValidGrantDuration(input.durationMs)
      ? null
      : "Invalid duration",
    input.reason === undefined ? null : validateRequestReason(input.reason),
  ];
  const error = errors.find((message) => message !== null);
  if (error) throw new AccessRequestError(error);
}

export async function submitAccessRequest(
  accessApi: AccessRequestApi,
  input: AccessRequestInput,
): Promise<AccessRequestSummary> {
  validateRequestInput(input);
  return await accessApi.create(input);
}

export function validateOverrideInput(input: AccessOverrideInput): void {
  const allKeys = input.allKeys === true;
  const errors = [
    validateLocationName(input.environment, "Environment"),
    input.folder === undefined ? null : validateLocationName(input.folder, "Folder"),
    validateRequestSelection(input.keys, allKeys),
    input.durationMs === undefined || isValidBreakGlassDuration(input.durationMs)
      ? null
      : "Invalid duration",
    validateOverrideReason(input.reason),
  ];
  const error = errors.find((message) => message !== null);
  if (error) throw new AccessRequestError(error);
}

export async function submitOverride(
  accessApi: AccessRequestApi,
  input: AccessOverrideInput,
): Promise<AccessRequestSummary> {
  validateOverrideInput(input);
  return await accessApi.createOverride({ ...input, reason: input.reason.trim() });
}

export interface GrantPayload {
  v: typeof GRANT_PAYLOAD_VERSION;
  kind: typeof GRANT_PAYLOAD_KIND;
  requestId: string;
  projectId: string;
  environmentId: string;
  folderId: string | null;
  requesterId: string;
  approverId: string;
  recipientKeyFingerprint: string;
  projectKeyVersion: number;
  issuedAt: number;
  expiresAt: number;
  values: Record<string, string>;
}

const PAYLOAD_FIELDS = [
  "v",
  "kind",
  "requestId",
  "projectId",
  "environmentId",
  "folderId",
  "requesterId",
  "approverId",
  "recipientKeyFingerprint",
  "projectKeyVersion",
  "issuedAt",
  "expiresAt",
  "values",
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sameKeys(actual: readonly string[], expected: readonly string[]): boolean {
  const a = [...actual].sort();
  const b = [...expected].sort();
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

function invalidGrant(detail: string): never {
  throw new AccessRequestError(`Refusing this grant: ${detail}.`, "GRANT_INVALID");
}

function parseGrantPayload(json: string): GrantPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    invalidGrant("the payload is not valid JSON");
  }
  if (!isPlainObject(raw)) invalidGrant("the payload is not an object");
  const fields = Object.keys(raw);
  if (!sameKeys(fields, PAYLOAD_FIELDS)) invalidGrant("the payload has unexpected fields");
  if (raw.v !== GRANT_PAYLOAD_VERSION || raw.kind !== GRANT_PAYLOAD_KIND) {
    invalidGrant("unsupported payload version");
  }
  for (const field of [
    "requestId",
    "projectId",
    "environmentId",
    "requesterId",
    "approverId",
    "recipientKeyFingerprint",
  ] as const) {
    if (typeof raw[field] !== "string") invalidGrant(`${field} is missing`);
  }
  if (raw.folderId !== null && typeof raw.folderId !== "string")
    invalidGrant("folderId is invalid");
  for (const field of ["projectKeyVersion", "issuedAt", "expiresAt"] as const) {
    if (!Number.isSafeInteger(raw[field])) invalidGrant(`${field} is invalid`);
  }
  if (!isPlainObject(raw.values)) invalidGrant("values are invalid");
  for (const value of Object.values(raw.values)) {
    if (typeof value !== "string") invalidGrant("values must be strings");
  }
  return raw as unknown as GrantPayload;
}

/** Encrypts the snapshot with a fresh AES key and wraps that key for the recipient only. */
export async function sealGrant(
  payload: GrantPayload,
  recipientPublicKey: string,
): Promise<{ wrappedKey: string; payload: string }> {
  const dataKey = await generateAESKey();
  const ciphertext = await encryptWithAES(dataKey, JSON.stringify(payload));
  if (ciphertext.length > MAX_GRANT_PAYLOAD_LENGTH) {
    throw new AccessRequestError("The selected values are too large for one grant");
  }
  const wrappedKey = await wrapAESKeyWithRSA(dataKey, await importPublicKey(recipientPublicKey));
  return { wrappedKey, payload: ciphertext };
}

export interface GrantExpectations {
  userId: string;
  keyFingerprint: string;
  now: number;
}

export function assertGrantRecipient(grant: AccessGrant, expected: GrantExpectations): void {
  if (grant.requesterId !== expected.userId) invalidGrant("it was issued to another account");
  if (grant.recipientKeyFingerprint !== expected.keyFingerprint) {
    invalidGrant("it was issued for a different encryption key");
  }
  if (grant.expiresAt <= expected.now) invalidGrant("it has expired");
}

/**
 * Decrypts a grant and checks that the sealed payload is bound to this exact request, recipient,
 * key, project, location and key list. Returns only the granted names, never anything else.
 */
export async function openGrant(
  grant: AccessGrant,
  privateKey: CryptoKey,
  expected: GrantExpectations,
): Promise<Record<string, string>> {
  assertGrantRecipient(grant, expected);
  const keysError = validateRequestKeys(grant.keys);
  if (keysError) invalidGrant(keysError);

  let json: string;
  try {
    const dataKey = await unwrapAESKeyWithRSA(grant.wrappedKey, privateKey);
    json = await decryptWithAES(dataKey, grant.payload);
  } catch {
    invalidGrant("it can't be decrypted with your key");
  }
  const payload = parseGrantPayload(json);

  const bindings: Array<[unknown, unknown, string]> = [
    [payload.requestId, grant.id, "request"],
    [payload.projectId, grant.projectId, "project"],
    [payload.environmentId, grant.environmentId, "environment"],
    [payload.folderId, grant.folderId, "folder"],
    [payload.requesterId, expected.userId, "recipient"],
    [payload.approverId, grant.approverId, "approver"],
    [payload.recipientKeyFingerprint, expected.keyFingerprint, "recipient key"],
    [payload.projectKeyVersion, grant.projectKeyVersion, "project key version"],
  ];
  for (const [actual, wanted, label] of bindings) {
    if (actual !== wanted) invalidGrant(`the sealed ${label} doesn't match this request`);
  }
  if (Math.min(payload.expiresAt, grant.expiresAt) <= expected.now) invalidGrant("it has expired");

  const names = Object.keys(payload.values);
  if (!sameKeys(names, grant.keys)) invalidGrant("it contains different keys than were approved");
  const namesError = validateRequestKeys(names);
  if (namesError) invalidGrant(namesError);

  return Object.fromEntries([...names].sort().map((name) => [name, payload.values[name]!]));
}

export interface AccessIdentity {
  userId: string;
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
}

export interface AccessDeps {
  api: AccessRequestApi;
  /** The ID of the signed-in account, which needs no encryption keys. Read fresh from the server. */
  accountId(): Promise<string>;
  /** The signed-in account, read fresh from the server. */
  identity(): Promise<AccessIdentity>;
  unlockPrivateKey(identity: AccessIdentity): Promise<CryptoKey>;
  now(): number;
}

export interface VerifiedReview {
  review: AccessReview;
  recipientPublicKey: string;
  recipientKeyFingerprint: string;
}

/** Everything the owner must see before anything is decrypted; throws instead of guessing. */
export async function prepareReview(deps: AccessDeps, requestId: string): Promise<VerifiedReview> {
  const review = await deps.api.getForReview(requestId);
  const { request } = review;
  if (request.id !== requestId) {
    throw new AccessRequestError("The server returned a different request than was asked for");
  }
  if (request.status !== "pending") {
    throw new AccessRequestError(
      `This request is ${request.status}; only pending requests can be approved`,
      "request_closed",
    );
  }
  if (!review.ownerCanApprove) {
    throw new AccessRequestError(
      request.kind === "protected_read"
        ? "Only another active project member can approve this protected-environment request"
        : "Approving access requests needs a Pro plan and an active (not archived) project",
      request.kind === "protected_read" ? undefined : "PRO_PLAN_REQUIRED",
    );
  }
  if (!review.source.ready) {
    throw new AccessRequestError(
      `${review.source.problem ?? "The requested secrets are unavailable"}. Deny it with \`relic access deny ${request.id}\`.`,
    );
  }
  if (!review.requesterPublicKey || !request.requester.email || !request.requester.emailVerified) {
    throw new AccessRequestError(
      "The requester's identity can't be verified (no verified email or key). Deny this request.",
      "REQUESTER_UNVERIFIED",
    );
  }
  if (!review.source.environmentId || !review.source.environmentName) {
    throw new AccessRequestError("The requested environment couldn't be resolved");
  }
  const fingerprint = await fingerprintPublicKey(review.requesterPublicKey);
  if (
    request.kind !== "protected_read" &&
    (!review.requesterKeyMatches || fingerprint !== request.recipientKeyFingerprint)
  ) {
    throw new AccessRequestError(
      "The requester's encryption key doesn't match the key they requested with. Deny this request.",
      "RECIPIENT_KEY_MISMATCH",
    );
  }
  return {
    review,
    recipientPublicKey: review.requesterPublicKey,
    recipientKeyFingerprint: fingerprint,
  };
}

export interface PreparedApproval extends VerifiedReview {
  durationMs: number;
  /** The account that reviews, and the only one that may then approve. */
  approverId: string;
}

/** The verified review with the duration that an approval grants: the approver's, or the requested one. */
export async function prepareApproval(
  deps: AccessDeps,
  requestId: string,
  grantDurationMs?: number,
): Promise<PreparedApproval> {
  const approverId = await deps.accountId();
  const verified = await prepareReview(deps, requestId);
  const durationMs = grantDurationMs ?? verified.review.request.requestedDurationMs;
  if (!isValidGrantDuration(durationMs)) throw new AccessRequestError("Invalid grant duration");
  return { ...verified, durationMs, approverId };
}

/**
 * What Relic Desktop shows and then confirms. `--review` and `--desktop` both use this, because
 * the app compares the two field by field and refuses any other field.
 */
export function toApproveAction({
  review,
  recipientKeyFingerprint,
  durationMs,
  approverId,
}: PreparedApproval) {
  const { request, source, projectKeyVersion } = review;
  return {
    kind: "access.approve",
    requestId: request.id,
    requestKind: request.kind ?? "secrets",
    projectId: request.projectId,
    projectName: request.projectName,
    requesterId: request.requester.id,
    requesterEmail: request.requester.email,
    requesterName: request.requester.name ?? null,
    recipientKeyFingerprint,
    environmentId: source.environmentId,
    environment: source.environmentName,
    folderId: source.folderId ?? null,
    folder: source.folderName ?? null,
    requestedEnvironment: request.environment,
    requestedFolder: request.folder ?? null,
    keys: [...request.keys].sort(),
    allKeys: request.allKeys === true,
    durationMs,
    reason: request.reason ?? null,
    projectKeyVersion,
    approverId,
  };
}

/** The login can change while a person reviews. An approval belongs to the account that reviewed. */
function assertSameApprover(verified: PreparedApproval, accountId: string): void {
  if (accountId === verified.approverId) return;
  throw new AccessRequestError(
    "The signed-in account changed between review and approval. Run `relic access approve` again.",
    "REVIEW_MISMATCH",
  );
}

export type ApproveOutcome =
  | { approved: false }
  | { approved: true; expiresAt: number; keyCount: number };

/**
 * Owner flow: verify the recipient, get explicit human confirmation, then decrypt only the
 * selected values locally and re-encrypt them for the requester. The project key never leaves.
 */
export async function approveAccessRequest(
  deps: AccessDeps,
  requestId: string,
  options: {
    durationMs?: number;
    confirm(review: PreparedApproval): Promise<boolean>;
  },
): Promise<ApproveOutcome> {
  const verified = await prepareApproval(deps, requestId, options.durationMs);
  const { durationMs } = verified;
  const { request } = verified.review;

  if (!(await options.confirm(verified))) return { approved: false };

  if (request.kind === "protected_read") {
    const { environmentId, folderId } = verified.review.source;
    // `prepareReview` refused a review without an environment.
    const reviewed = { environmentId: environmentId!, folderId };
    assertSameApprover(verified, await deps.accountId());
    const result = await deps.api.approveProtectedRead(
      request.id,
      deps.now() + durationMs,
      reviewed,
    );
    return {
      approved: true,
      expiresAt: result.expiresAt,
      keyCount: request.allKeys ? 0 : request.keys.length,
    };
  }

  const identity = await deps.identity();
  assertSameApprover(verified, identity.userId);
  const source = await deps.api.getApprovalSource(request.id);
  assertSourceMatchesReview(verified, source);

  const privateKey = await deps.unlockPrivateKey(identity);
  let projectKey: CryptoKey;
  try {
    projectKey = await unwrapAESKeyWithRSA(source.encryptedProjectKey, privateKey);
  } catch {
    throw new AccessRequestError("Could not decrypt the project key with your key");
  }
  const values: Record<string, string> = {};
  for (const secret of source.secrets) {
    values[secret.key] = await decryptSecret(projectKey, secret.encryptedValue, {
      key: secret.key,
      environmentId: source.environmentId,
      folderId: source.folderId,
    });
  }

  const issuedAt = deps.now();
  const sealed = await sealGrant(
    {
      v: GRANT_PAYLOAD_VERSION,
      kind: GRANT_PAYLOAD_KIND,
      requestId: request.id,
      projectId: request.projectId,
      environmentId: source.environmentId,
      folderId: source.folderId,
      requesterId: request.requester.id,
      approverId: identity.userId,
      recipientKeyFingerprint: verified.recipientKeyFingerprint,
      projectKeyVersion: source.projectKeyVersion,
      issuedAt,
      expiresAt: issuedAt + durationMs,
      values,
    },
    verified.recipientPublicKey,
  );

  const result = await deps.api.approve({
    requestId: request.id,
    environmentId: source.environmentId,
    folderId: source.folderId ?? undefined,
    projectKeyVersion: source.projectKeyVersion,
    sourceFingerprint: source.sourceFingerprint,
    recipientKeyFingerprint: verified.recipientKeyFingerprint,
    expiresAt: issuedAt + durationMs,
    ...sealed,
  });
  return { approved: true, expiresAt: result.expiresAt, keyCount: source.secrets.length };
}

/**
 * The source read happens after the owner confirmed; refuse to seal anything if it describes a
 * different request, recipient, location, key version or key list than the one reviewed.
 */
export function assertSourceMatchesReview(verified: VerifiedReview, source: ApprovalSource): void {
  const { request, source: reviewed, projectKeyVersion } = verified.review;
  const checks: Array<[unknown, unknown]> = [
    [source.requestId, request.id],
    [source.projectId, request.projectId],
    [source.requesterId, request.requester.id],
    [source.recipientKeyFingerprint, verified.recipientKeyFingerprint],
    [source.environmentId, reviewed.environmentId],
    [source.environmentName, reviewed.environmentName],
    [source.folderId, reviewed.folderId],
    [source.folderName, reviewed.folderName],
    [source.projectKeyVersion, projectKeyVersion],
  ];
  const keys = source.secrets.map((secret) => secret.key);
  if (
    checks.some(([actual, expected]) => actual !== expected) ||
    new Set(keys).size !== keys.length ||
    !sameKeys(keys, request.keys)
  ) {
    throw new AccessRequestError(
      "The request changed between review and approval. Run `relic access approve` again.",
      "REVIEW_MISMATCH",
    );
  }
}

/** Requester flow: fetch through the server's checks, then verify and open the grant locally. */
export async function loadGrantedSecrets(
  deps: AccessDeps,
  requestId: string,
): Promise<{ grant: AccessGrant; secrets: Record<string, string> }> {
  const result = await deps.api.fetchGrant(requestId);
  if (!result.ok) {
    throw new AccessRequestError(
      result.message,
      result.requestClosed ? "request_closed" : result.code,
    );
  }
  if (result.grant.id !== requestId) invalidGrant("the server returned a different request");

  const identity = await deps.identity();
  const expected = {
    userId: identity.userId,
    keyFingerprint: await fingerprintPublicKey(identity.publicKey),
    now: deps.now(),
  };
  assertGrantRecipient(result.grant, expected);
  const privateKey = await deps.unlockPrivateKey(identity);
  return { grant: result.grant, secrets: await openGrant(result.grant, privateKey, expected) };
}
