import {
  type BulkImportSecret,
  type DotenvParseResult,
  detectType,
  parseDotenv,
  type ValidationError,
  type ValidationResult,
  validateBulkImportJson,
} from "@repo/bulk-import";

export {
  type BulkImportSecret,
  detectType,
  type ValidationError,
  type ValidationResult,
  validateBulkImportJson,
} from "@repo/bulk-import";

export type CollisionAction = "skip" | "overwrite" | "cancel";

export interface CollisionInfo {
  key: string;
  existingSecretId: string;
}

export type BulkImportFormat = "env" | "json";

export type SecretType = BulkImportSecret["type"];

/** Keeps a known type while the value still fits it; unknown keys fall back to detection. */
export function resolveType(value: string, knownType?: SecretType): SecretType {
  if (!knownType) return detectType(value);
  if (knownType === "string") return "string";
  return detectType(value) === knownType ? knownType : "string";
}

function escapeDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
}

/** Whether the `.env` reader gives this exact value back when it stands without quotes. */
function readsBackUnquoted(value: string): boolean {
  const { secrets, invalidLines } = parseDotenv(`K=${value}`);
  return secrets.length === 1 && invalidLines.length === 0 && secrets[0]?.value === value;
}

/** Multiline values (e.g. pretty-printed JSON) stay readable in single quotes, which take no escapes. */
export function formatEnvValue(value: string): string {
  if (value.includes("\n") && !/['\r]/.test(value)) return `'${value}'`;
  if (!/[\s#"']/.test(value) && readsBackUnquoted(value)) return value;
  return `"${escapeDoubleQuoted(value)}"`;
}

/** Reads `.env` text the way `relic import` does, and keeps the known types. */
export function readEnvContent(
  content: string,
  knownTypes?: ReadonlyMap<string, SecretType>,
): DotenvParseResult {
  const reading = parseDotenv(content);
  return {
    ...reading,
    secrets: reading.secrets.map((s) => ({
      ...s,
      type: resolveType(String(s.value), knownTypes?.get(s.key)),
    })),
  };
}

export function parseEnvContent(
  content: string,
  knownTypes?: ReadonlyMap<string, SecretType>,
): BulkImportSecret[] {
  return readEnvContent(content, knownTypes).secrets;
}

export interface EditorProblem extends ValidationError {
  /** The 1-based line of the text the problem is on. */
  line?: number;
}

export interface EditorValidation extends ValidationResult {
  errors: EditorProblem[];
  /** A line of the `.env` text can't be read, so the text can't change its format without losing it. */
  hasUnreadableLine: boolean;
}

/** Problems are in the order of the text. */
export function validateEnvContent(
  content: string,
  knownTypes?: ReadonlyMap<string, SecretType>,
): EditorValidation {
  const { secrets, lines, invalidLines } = readEnvContent(content, knownTypes);
  const result = validateBulkImportJson(secrets);
  if (invalidLines.length === 0) {
    const errors = result.errors.map((error) => withLine(error, lines));
    return { ...result, errors, hasUnreadableLine: false };
  }
  // Without an index the error is that there are no secrets, which the lines explain better.
  const entryErrors: EditorProblem[] = result.errors
    .filter((error) => error.index !== undefined)
    .map((error) => withLine(error, lines));
  const errors = [...entryErrors, ...invalidLines].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { ...result, valid: false, errors, hasUnreadableLine: true };
}

function withLine(error: ValidationError, lines: number[]): EditorProblem {
  return { ...error, line: error.index === undefined ? undefined : lines[error.index] };
}

/** A value holding a JSON object or array is shown as nested JSON instead of an escaped string. */
export function expandJsonValue(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === "object" && parsed !== null ? parsed : value;
  } catch {
    return value;
  }
}

/**
 * Turns a nested JSON value back into the stored string. An unchanged value keeps its original
 * text byte for byte; an edited one follows the original's layout (pretty when it was multi-line).
 */
export function stringifyJsonValue(value: object, original?: string): string {
  if (original !== undefined) {
    const previous = expandJsonValue(original);
    if (typeof previous === "object" && JSON.stringify(previous) === JSON.stringify(value)) {
      return original;
    }
    if (original.includes("\n")) return JSON.stringify(value, null, 2);
  }
  return JSON.stringify(value);
}

/** Converts nested JSON values in editor items back to strings before validation. */
export function collapseJsonValues(
  data: unknown,
  originals?: ReadonlyMap<string, string>,
): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((item: unknown) => {
    if (typeof item !== "object" || item === null || !("value" in item)) return item;
    const { value } = item;
    if (typeof value !== "object" || value === null) return item;
    const key = "key" in item && typeof item.key === "string" ? item.key : undefined;
    return {
      ...item,
      value: stringifyJsonValue(value, key ? originals?.get(key) : undefined),
      type: "string",
    };
  });
}

export function envToJson(
  envContent: string,
  scopeMap?: ReadonlyMap<string, string>,
  knownTypes?: ReadonlyMap<string, SecretType>,
): string {
  const secrets = parseEnvContent(envContent, knownTypes).map((s) => ({
    key: s.key,
    value: typeof s.value === "string" ? expandJsonValue(s.value) : s.value,
    type: s.type,
    scope: scopeMap?.get(s.key) || "shared",
  }));
  return JSON.stringify(secrets, null, 2);
}

export function jsonToEnv(jsonContent: string, originals?: ReadonlyMap<string, string>): string {
  try {
    let parsed = JSON.parse(jsonContent);
    if (!Array.isArray(parsed)) {
      if (typeof parsed === "object" && parsed !== null && "key" in parsed) {
        parsed = [parsed];
      } else {
        return "";
      }
    }

    const lines: string[] = [];
    for (const item of parsed) {
      if (typeof item === "object" && item !== null) {
        const hasKey = "key" in item && typeof item.key === "string";
        const hasValue = "value" in item;

        if (hasKey && hasValue) {
          const key = String(item.key);
          const raw: unknown = item.value;
          const value =
            typeof raw === "object" && raw !== null
              ? stringifyJsonValue(raw, originals?.get(key))
              : raw !== undefined && raw !== null
                ? String(raw)
                : "";
          if (key === "" && value === "") continue;

          lines.push(`${key}=${formatEnvValue(value)}`);
        }
      }
    }
    return lines.join("\n");
  } catch {
    return "";
  }
}

/** Secrets the editor would overwrite without the user having loaded them into the editor. */
export function findCollisions(
  editorKeys: string[],
  existingSecrets: ReadonlyArray<{ id: string; key: string }>,
  prefilledSecretIds: ReadonlySet<string>,
): CollisionInfo[] {
  const keys = new Set(editorKeys);
  return existingSecrets
    .filter((s) => keys.has(s.key) && !prefilledSecretIds.has(s.id))
    .map((s) => ({ key: s.key, existingSecretId: s.id }));
}

export function computeRemovedKeys(existingKeys: string[], editorKeys: string[]): string[] {
  const editorKeySet = new Set(editorKeys);
  return existingKeys.filter((key) => !editorKeySet.has(key));
}
