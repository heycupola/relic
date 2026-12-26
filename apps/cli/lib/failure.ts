import { AuthNetworkError } from "@repo/auth";
import { CryptoError } from "@repo/crypto";
import { NetworkError } from "./api";
import {
  convexErrorData,
  isAuthError,
  NO_KEYS_HISTORY_MESSAGE,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_AVAILABLE_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
} from "./cli";
import { ProjectKeyError } from "./crypto";
import {
  JSON_ERROR_CODES,
  type JsonErrorCode,
  type JsonErrorDetails,
  type JsonFailure,
  pickJsonErrorDetails,
} from "./json";

export type Failure = JsonFailure;

const CODE_BY_MESSAGE: ReadonlyMap<string, JsonErrorCode> = new Map([
  [NOT_LOGGED_IN_MESSAGE, "not_logged_in"],
  [NO_PASSWORD_MESSAGE, "password_required"],
  [NO_PASSWORD_AVAILABLE_MESSAGE, "password_required"],
  [NO_KEYS_MESSAGE, "no_keys"],
  [NO_KEYS_HISTORY_MESSAGE, "no_keys"],
]);

const CODE_BY_CONVEX: ReadonlyMap<string, JsonErrorCode> = new Map([
  ["PROJECT_NOT_FOUND", "project_not_found"],
  ["ENVIRONMENT_NOT_FOUND", "environment_not_found"],
  ["FOLDER_NOT_FOUND", "folder_not_found"],
  ["SECRET_NOT_FOUND", "secret_not_found"],
  ["INVALID_ARGUMENTS", "invalid_option"],
]);

// The limits of an environment (its number of secrets) are not here: no plan lifts them.
const REFUSAL_BY_CONVEX: ReadonlyMap<string, JsonErrorCode> = new Map([
  ["RATE_LIMIT_EXCEEDED", "rate_limited"],
  ["PROTECTED_ENVIRONMENT_ACCESS_REQUIRED", "grant_required"],
  ["INSUFFICIENT_PERMISSION", "permission_denied"],
  ["INSUFFICIENT_ROLE", "permission_denied"],
  ["PROJECT_INACCESSIBLE", "project_inaccessible"],
  ["PRO_PLAN_REQUIRED", "plan_required"],
  ["TEAM_PLAN_REQUIRED", "plan_required"],
  ["PROTECTED_ENVIRONMENT_PRO_REQUIRED", "plan_required"],
  ["PROJECTS_LIMIT_REACHED", "plan_required"],
  ["PROJECT_SHARES_LIMIT_REACHED", "plan_required"],
]);

/** The error and what it wraps, outermost first. */
function errorChain(err: unknown): unknown[] {
  const chain = new Set<unknown>();
  let current = err;
  while (current !== undefined && current !== null && !chain.has(current)) {
    chain.add(current);
    if (!(current instanceof Error)) break;
    current = current instanceof ProjectKeyError ? current.originalError : current.cause;
  }
  return [...chain];
}

function isWrongPassword(err: unknown): err is Error {
  if (err instanceof ProjectKeyError) return err.code === "DECRYPTION_FAILED";
  // RSA, AES and service account failures share the code, so the message has to tell them apart.
  return (
    err instanceof CryptoError &&
    err.code === "DECRYPTION_FAILED" &&
    err.message.startsWith("Failed to decrypt private key")
  );
}

function classify(err: unknown): Failure | null {
  if (err instanceof AuthNetworkError || err instanceof NetworkError) {
    return { code: "network", message: err.message };
  }
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  if (isWrongPassword(err)) return { code: "password_incorrect", message: err.message };
  if (err instanceof ProjectKeyError && err.code === "NO_PASSWORD") {
    return { code: "password_required", message: err.message };
  }
  const code = err instanceof Error ? CODE_BY_MESSAGE.get(err.message) : undefined;
  return code && err instanceof Error ? { code, message: err.message } : null;
}

/**
 * A failure that any command can meet, whatever error class carries it: no session, the
 * server out of reach, no stored master password, a stored one that is wrong, or an account
 * without keys. Null for a failure of the command's own.
 */
export function sharedFailure(err: unknown): Failure | null {
  for (const item of errorChain(err)) {
    const failure = classify(item);
    if (failure) return failure;
  }
  return null;
}

function ownCode(err: unknown): JsonErrorCode | undefined {
  if (!(err instanceof Error) || !("code" in err)) return undefined;
  return JSON_ERROR_CODES.find((code) => code === err.code);
}

/** What a command's own error carries in `details`, such as the link of a plan refusal. */
function ownDetails(err: unknown): JsonErrorDetails {
  if (!(err instanceof Error) || !("details" in err)) return {};
  const { details } = err;
  return typeof details === "object" && details !== null ? pickJsonErrorDetails(details) : {};
}

function isWebUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//.test(value);
}

/**
 * What the server put into its error, over the Convex client or the HTTP API. The HTTP API's
 * errors are read by shape, because tests replace the module that defines their class.
 */
function serverErrorData(err: unknown): Record<string, unknown> | null {
  const data = convexErrorData(err);
  if (data) return data;
  if (!(err instanceof Error) || !("serverError" in err)) return null;
  const { serverError } = err;
  return typeof serverError === "object" && serverError !== null ? { ...serverError } : null;
}

/**
 * A refusal that the server words itself, whatever the command: too many requests (with the
 * wait), a plan that doesn't cover the action, a role that doesn't allow it, a project that is
 * archived or out of reach, or a protected environment without an access grant. Null for
 * anything else.
 */
export function serverRefusal(err: unknown): Failure | null {
  const data = serverErrorData(err);
  const code = typeof data?.code === "string" ? REFUSAL_BY_CONVEX.get(data.code) : undefined;
  if (!data || !code) return null;

  const failure: Failure = { code, message: parseConvexError(err).message };
  if (code === "rate_limited") {
    // The server uses the same code for fixed maximums, such as the service accounts of a
    // project. Those come without a wait, and waiting doesn't lift them.
    const seconds = data.retryAfterSeconds;
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
    failure.retryAfterSeconds = Math.ceil(seconds);
  }
  if (code === "plan_required" && isWebUrl(data.upgradeUrl)) failure.upgradeUrl = data.upgradeUrl;
  return failure;
}

/** The server found that what was reviewed is no longer current, at the approval or the publication. */
export function changedSinceReview(err: unknown): boolean {
  return serverErrorData(err)?.reviewChanged === true;
}

/**
 * Any error as a code and a message for the `--json` envelope: a shared failure first, then
 * an error that carries its own code and details, then the backend's code, then `failed`.
 */
export function toFailure(err: unknown, fallback?: string): Failure {
  const shared = sharedFailure(err);
  if (shared) return shared;
  const parsed = parseConvexError(err);
  const hasMessage = err instanceof Error && parsed.message !== "";
  const message = hasMessage ? parsed.message : (fallback ?? parsed.message);

  const own = ownCode(err);
  if (own) return { code: own, message, ...ownDetails(err) };
  const refusal = serverRefusal(err);
  if (refusal) return { ...refusal, message };
  return { code: CODE_BY_CONVEX.get(parsed.code ?? "") ?? "failed", message };
}

/**
 * The `--json` form of a failure that a command already mapped for its text output. A shared
 * failure sets the code and the command keeps its message. An unreachable server is the
 * exception, because a command's own text for it can be a general one.
 */
export function toJsonFailure(err: unknown, own: Failure): Failure {
  const shared = sharedFailure(err);
  if (shared) {
    return { code: shared.code, message: shared.code === "network" ? shared.message : own.message };
  }
  // A command's own mapping ends in `failed` for what it doesn't know. The server may say more.
  if (own.code !== "failed") return own;
  const refusal = serverRefusal(err);
  return refusal ? { ...refusal, message: own.message } : own;
}
