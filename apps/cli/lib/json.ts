export const JSON_ERROR_CODES = [
  "not_logged_in",
  "password_required",
  "password_incorrect",
  "no_keys",
  "network",
  "no_config",
  "environment_not_found",
  "folder_not_found",
  "secret_not_found",
  "secret_exists",
  "project_not_found",
  "item_not_found",
  "invalid_option",
  "failed",
] as const;

export type JsonErrorCode = (typeof JSON_ERROR_CODES)[number];

export interface JsonError {
  error: { code: JsonErrorCode; message: string };
}

export function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

export function printJsonError(code: JsonErrorCode, message: string): void {
  printJson({ error: { code, message } } satisfies JsonError);
}
