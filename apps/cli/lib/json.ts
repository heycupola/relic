export const JSON_ERROR_CODES = [
  "not_logged_in",
  "password_required",
  "password_incorrect",
  "no_keys",
  "network",
  "rate_limited",
  "no_config",
  "environment_not_found",
  "folder_not_found",
  "secret_not_found",
  "secret_exists",
  "project_not_found",
  "project_inaccessible",
  "item_not_found",
  "permission_denied",
  "plan_required",
  "grant_required",
  "desktop_unavailable",
  "desktop_unsupported",
  "approval_required",
  "approval_busy",
  "approval_failed",
  "ticket_rejected",
  "review_changed",
  "invalid_option",
  "failed",
] as const;

export type JsonErrorCode = (typeof JSON_ERROR_CODES)[number];

/** What an error document can carry beside its code and message. */
export interface JsonErrorDetails {
  /** The command costs money and was called without `--yes`. */
  confirmation?: "payment";
  /** What is to be confirmed, without the hint to run the command again. */
  confirmationMessage?: string;
  /** Where the plan can be changed. */
  upgradeUrl?: string;
  /** How long the server asks to wait before the next request. */
  retryAfterSeconds?: number;
}

export interface JsonFailure extends JsonErrorDetails {
  code: JsonErrorCode;
  message: string;
}

export interface JsonError {
  error: JsonFailure;
}

/** The details of an object, and nothing else it holds. */
export function pickJsonErrorDetails(from: JsonErrorDetails): JsonErrorDetails {
  const details: JsonErrorDetails = {};
  if (from.confirmation === "payment") details.confirmation = from.confirmation;
  if (typeof from.confirmationMessage === "string") {
    details.confirmationMessage = from.confirmationMessage;
  }
  if (typeof from.upgradeUrl === "string") details.upgradeUrl = from.upgradeUrl;
  if (typeof from.retryAfterSeconds === "number")
    details.retryAfterSeconds = from.retryAfterSeconds;
  return details;
}

export function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

export function printJsonError(failure: JsonFailure): void;
export function printJsonError(code: JsonErrorCode, message: string): void;
export function printJsonError(first: JsonFailure | JsonErrorCode, text?: string): void {
  const failure = typeof first === "string" ? { code: first, message: text ?? "" } : first;
  // Built key by key, so that nothing else on a failure object can reach the document.
  const error: JsonFailure = {
    code: failure.code,
    message: failure.message,
    ...pickJsonErrorDetails(failure),
  };
  printJson({ error } satisfies JsonError);
}
