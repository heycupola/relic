import { AuthNetworkError } from "@repo/auth";
import { CryptoError } from "@repo/crypto";
import { NetworkError } from "./api";
import {
  isAuthError,
  NO_KEYS_HISTORY_MESSAGE,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_AVAILABLE_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
} from "./cli";
import { ProjectKeyError } from "./crypto";
import { JSON_ERROR_CODES, type JsonErrorCode } from "./json";

export interface Failure {
  code: JsonErrorCode;
  message: string;
}

const CODE_BY_MESSAGE: ReadonlyMap<string, JsonErrorCode> = new Map([
  [NOT_LOGGED_IN_MESSAGE, "not_logged_in"],
  [NO_PASSWORD_MESSAGE, "password_required"],
  [NO_PASSWORD_AVAILABLE_MESSAGE, "password_required"],
  [NO_KEYS_MESSAGE, "no_keys"],
  [NO_KEYS_HISTORY_MESSAGE, "no_keys"],
]);

const CODE_BY_CONVEX: Record<string, JsonErrorCode> = {
  PROJECT_NOT_FOUND: "project_not_found",
  ENVIRONMENT_NOT_FOUND: "environment_not_found",
  FOLDER_NOT_FOUND: "folder_not_found",
  SECRET_NOT_FOUND: "secret_not_found",
  INVALID_ARGUMENTS: "invalid_option",
};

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

/**
 * Any error as a code and a message for the `--json` envelope: a shared failure first, then
 * an error that carries its own code, then the backend's code, then `failed`.
 */
export function toFailure(err: unknown, fallback?: string): Failure {
  const shared = sharedFailure(err);
  if (shared) return shared;
  const parsed = parseConvexError(err);
  const hasMessage = err instanceof Error && parsed.message !== "";
  return {
    code: ownCode(err) ?? CODE_BY_CONVEX[parsed.code ?? ""] ?? "failed",
    message: hasMessage ? parsed.message : (fallback ?? parsed.message),
  };
}

/**
 * The `--json` form of a failure that a command already mapped for its text output. A shared
 * failure sets the code and the command keeps its message. An unreachable server is the
 * exception, because a command's own text for it can be a general one.
 */
export function toJsonFailure(err: unknown, own: Failure): Failure {
  const shared = sharedFailure(err);
  if (!shared) return own;
  return { code: shared.code, message: shared.code === "network" ? shared.message : own.message };
}
