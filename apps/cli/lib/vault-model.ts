import type { JsonErrorCode } from "./json";
import { isProfileName, isSafeOutputKey } from "./profiles";

export type VaultKind =
  | "api"
  | "login"
  | "database"
  | "ssh"
  | "certificate"
  | "file"
  | "note"
  | "secret";

export const VAULT_KINDS: readonly VaultKind[] = [
  "api",
  "login",
  "database",
  "ssh",
  "certificate",
  "file",
  "note",
  "secret",
];

export interface VaultInput {
  kind: VaultKind;
  name: string;
  fields: Record<string, string>;
}

/** A replacement document whose kind is known and whose name and fields are not validated yet. */
export interface VaultDraft {
  kind: VaultKind;
  name: unknown;
  fields: Record<string, unknown>;
}

/** The changes of `vault update --merge`. A null field is removed, a missing key is kept. */
export interface VaultMerge {
  name?: string;
  fields: Record<string, string | null>;
}

export interface VaultLink {
  projectId: string;
  environmentId: string;
  environment: string;
  profile?: string;
  folder?: string;
  as: string;
  field: string;
  override: boolean;
}

export interface VaultFieldSpec {
  name: string;
  label: string;
  required: boolean;
  /** Masked on input; identifiers such as usernames and hosts are not. */
  secret: boolean;
  multiline: boolean;
  maxBytes: number;
  format?: "port" | "timestamp";
}

export interface VaultKindSpec {
  label: string;
  primary: string;
  fields: readonly VaultFieldSpec[];
  /** At least one of these fields must be present. */
  requireOneOf?: readonly string[];
  /** Field that `--generate` fills with a random password. */
  generate?: string;
}

export const MAX_NAME_LENGTH = 128;
export const MAX_FIELD_BYTES = 8 * 1024;
export const MAX_TEXT_BYTES = 64 * 1024;
export const MAX_ITEM_BYTES = 128 * 1024;
export const MAX_VAULT_INPUT_BYTES = 256 * 1024;

export const DEVELOPMENT_ENVIRONMENTS: readonly string[] = ["dev", "development", "local"];

type FieldOptions = Partial<Pick<VaultFieldSpec, "required" | "secret" | "format">>;

function line(name: string, label: string, options: FieldOptions = {}): VaultFieldSpec {
  return {
    name,
    label,
    required: options.required ?? false,
    secret: options.secret ?? false,
    multiline: false,
    maxBytes: MAX_FIELD_BYTES,
    format: options.format,
  };
}

function text(name: string, label: string, options: FieldOptions = {}): VaultFieldSpec {
  return {
    name,
    label,
    required: options.required ?? false,
    secret: options.secret ?? false,
    multiline: true,
    maxBytes: MAX_TEXT_BYTES,
  };
}

/** Optional expiry kept inside the encrypted item, like every other field. */
export const EXPIRES_AT_FIELD = "expires_at";
const expiresAt = () => line(EXPIRES_AT_FIELD, "Expires at", { format: "timestamp" });

export const VAULT_KIND_SPECS: Readonly<Record<VaultKind, VaultKindSpec>> = {
  api: {
    label: "API credential",
    primary: "value",
    fields: [
      line("value", "API key", { required: true, secret: true }),
      line("key_id", "Key ID"),
      line("url", "URL"),
      expiresAt(),
    ],
  },
  login: {
    label: "Login",
    primary: "password",
    generate: "password",
    fields: [
      line("username", "Username", { required: true }),
      line("password", "Password", { required: true, secret: true }),
      line("url", "URL"),
      expiresAt(),
    ],
  },
  database: {
    label: "Database connection",
    primary: "url",
    generate: "password",
    requireOneOf: ["url", "host"],
    fields: [
      line("url", "Connection URL", { secret: true }),
      line("host", "Host"),
      line("port", "Port", { format: "port" }),
      line("database", "Database"),
      line("username", "Username"),
      line("password", "Password", { secret: true }),
      expiresAt(),
    ],
  },
  ssh: {
    label: "SSH key",
    primary: "private_key",
    fields: [
      text("private_key", "Private key", { required: true, secret: true }),
      text("public_key", "Public key"),
      line("passphrase", "Passphrase", { secret: true }),
      line("host", "Host"),
      line("username", "Username"),
      expiresAt(),
    ],
  },
  certificate: {
    label: "Certificate",
    primary: "certificate",
    fields: [
      text("certificate", "Certificate", { required: true }),
      text("private_key", "Private key", { secret: true }),
      text("chain", "Certificate chain"),
      line("passphrase", "Passphrase", { secret: true }),
      expiresAt(),
    ],
  },
  file: {
    label: "File",
    primary: "content",
    fields: [
      line("filename", "File name", { required: true }),
      text("content", "Content", { required: true, secret: true }),
    ],
  },
  note: {
    label: "Secure note",
    primary: "body",
    fields: [text("body", "Note", { required: true, secret: true })],
  },
  secret: {
    label: "Secret",
    primary: "value",
    generate: "value",
    fields: [line("value", "Value", { required: true, secret: true }), expiresAt()],
  },
};

/** Validation failures name properties and limits, never the submitted values. */
export class VaultValidationError extends Error {
  override name = "VaultValidationError";
}

export class VaultItemNotFoundError extends Error {
  override name = "VaultItemNotFoundError";
  readonly code: JsonErrorCode = "item_not_found";

  constructor() {
    super("Vault item not found.");
  }
}

function fail(message: string): never {
  throw new VaultValidationError(message);
}

// The backend refuses every other item reference.
const VAULT_REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RESOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const FIELD_NAME = /^[a-z][a-z0-9_]{0,31}$/;
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// oxlint-disable-next-line no-control-regex
const NUL = /\u0000/;
const LINE_BREAK = /[\r\n]/;
const PORT = /^\d{1,5}$/;
const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;
const MIN_TIMESTAMP_YEAR = 1970;
const MAX_OFFSET_MINUTES = 14 * 60;

const encoder = new TextEncoder();

function byteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

export function isVaultKind(value: unknown): value is VaultKind {
  return typeof value === "string" && (VAULT_KINDS as readonly string[]).includes(value);
}

export function isVaultReference(value: string): boolean {
  return VAULT_REFERENCE.test(value);
}

export function isVaultFieldName(value: string): boolean {
  return FIELD_NAME.test(value);
}

export function getVaultFieldSpec(kind: VaultKind, field: string): VaultFieldSpec | undefined {
  return VAULT_KIND_SPECS[kind].fields.find((spec) => spec.name === field);
}

export function isDevelopmentEnvironment(name: string): boolean {
  return DEVELOPMENT_ENVIRONMENTS.includes(name.toLowerCase());
}

export function supportsExpiry(kind: VaultKind): boolean {
  return getVaultFieldSpec(kind, EXPIRES_AT_FIELD) !== undefined;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Parses an RFC 3339 timestamp with an explicit `Z` or `±HH:MM` offset into epoch
 * milliseconds. Dates that `Date` would silently roll over (Feb 30, 24:00) are rejected.
 */
export function parseVaultTimestamp(value: string, what = "Timestamp"): number {
  const invalid = () =>
    fail(`${what} must be an ISO 8601 time with a timezone, e.g. 2027-01-31T00:00:00Z.`);
  const match = TIMESTAMP.exec(value);
  if (!match) invalid();
  const [, y, mo, d, h, mi, s, frac, zulu, sign, oh, om] = match!;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  if (
    year < MIN_TIMESTAMP_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    invalid();
  }
  let offset = 0;
  if (!zulu) {
    const minutes = Number(oh) * 60 + Number(om);
    if (Number(om) > 59 || minutes > MAX_OFFSET_MINUTES) invalid();
    offset = (sign === "-" ? -1 : 1) * minutes;
  }
  const millis = frac ? Number(frac.padEnd(3, "0")) : 0;
  return Date.UTC(year, month - 1, day, hour, minute, second, millis) - offset * 60_000;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function assertOnlyKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  what: string,
): void {
  if (Object.keys(record).some((key) => !allowed.includes(key))) {
    fail(`${what} has unsupported properties. Allowed: ${allowed.join(", ")}.`);
  }
}

export function parseVaultName(value: unknown): string {
  if (typeof value !== "string") fail("`name` must be a string.");
  const name = value.trim();
  if (name.length === 0) fail("`name` must not be empty.");
  if (name.length > MAX_NAME_LENGTH)
    fail(`\`name\` must be at most ${MAX_NAME_LENGTH} characters.`);
  if (CONTROL_CHARS.test(name)) fail("`name` must not contain control characters.");
  return name;
}

function parseFieldValue(spec: VaultFieldSpec, value: unknown): string {
  if (typeof value !== "string") fail(`Field \`${spec.name}\` must be a string.`);
  if (value.length === 0) fail(`Field \`${spec.name}\` must not be empty.`);
  if (byteLength(value) > spec.maxBytes) {
    fail(`Field \`${spec.name}\` exceeds ${spec.maxBytes} bytes.`);
  }
  if (NUL.test(value)) fail(`Field \`${spec.name}\` must not contain NUL characters.`);
  if (!spec.multiline && LINE_BREAK.test(value)) {
    fail(`Field \`${spec.name}\` must be a single line.`);
  }
  if (spec.format === "port") {
    const port = PORT.test(value) ? Number(value) : Number.NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      fail(`Field \`${spec.name}\` must be a port between 1 and 65535.`);
    }
  }
  if (spec.format === "timestamp") parseVaultTimestamp(value, `Field \`${spec.name}\``);
  return value;
}

export function parseVaultFields(kind: VaultKind, value: unknown): Record<string, string> {
  const spec = VAULT_KIND_SPECS[kind];
  if (!isPlainRecord(value)) fail("`fields` must be an object of strings.");

  const allowed = spec.fields.map((field) => field.name);
  assertOnlyKeys(value, allowed, `A ${kind} item`);

  const fields: Record<string, string> = {};
  let total = 0;
  for (const field of spec.fields) {
    if (!Object.hasOwn(value, field.name)) {
      if (field.required) fail(`Field \`${field.name}\` is required for ${kind} items.`);
      continue;
    }
    const parsed = parseFieldValue(field, value[field.name]);
    total += byteLength(parsed);
    fields[field.name] = parsed;
  }

  if (spec.requireOneOf && !spec.requireOneOf.some((name) => Object.hasOwn(fields, name))) {
    fail(
      `A ${kind} item needs at least one of: ${spec.requireOneOf.map((n) => `\`${n}\``).join(", ")}.`,
    );
  }
  if (total > MAX_ITEM_BYTES) fail(`Item fields exceed ${MAX_ITEM_BYTES} bytes in total.`);
  return fields;
}

function parseInputShape(input: unknown): { kind: VaultKind; name: unknown; fields: unknown } {
  if (!isPlainRecord(input)) fail("Vault input must be an object with kind, name and fields.");
  assertOnlyKeys(input, ["kind", "name", "fields"], "Vault input");

  const kind = own(input, "kind");
  if (!isVaultKind(kind)) fail(`\`kind\` must be one of: ${VAULT_KINDS.join(", ")}.`);
  return { kind, name: own(input, "name"), fields: own(input, "fields") };
}

export function parseVaultInput(input: unknown): VaultInput {
  const { kind, name, fields } = parseInputShape(input);
  return { kind, name: parseVaultName(name), fields: parseVaultFields(kind, fields) };
}

function parseBoundedJson(text: string): unknown {
  if (byteLength(text) > MAX_VAULT_INPUT_BYTES) {
    fail(`Input exceeds ${MAX_VAULT_INPUT_BYTES} bytes.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    // The parser's message can quote the input.
    fail("Input is not valid JSON.");
  }
}

/** Parses the bounded `--stdin` protocol: one JSON VaultInput document. */
export function parseVaultInputText(text: string): VaultInput {
  return parseVaultInput(parseBoundedJson(text));
}

/** The same document before validation, so that `--generate` can fill in a required field. */
export function parseVaultDraftText(text: string): VaultDraft {
  const { kind, name, fields } = parseInputShape(parseBoundedJson(text));
  if (!isPlainRecord(fields)) fail("`fields` must be an object of strings.");
  return { kind, name, fields };
}

function isKnownField(name: string): boolean {
  return VAULT_KINDS.some((kind) => getVaultFieldSpec(kind, name) !== undefined);
}

/** Parses the `--stdin --merge` document. Its fields are checked against a kind when merged. */
export function parseVaultMergeText(text: string): VaultMerge {
  const input = parseBoundedJson(text);
  if (!isPlainRecord(input)) fail("Merge input must be an object with name and fields.");
  assertOnlyKeys(input, ["name", "fields"], "Merge input");

  const fields = Object.hasOwn(input, "fields") ? input.fields : {};
  if (!isPlainRecord(fields)) fail("`fields` must be an object of strings or null.");
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === "string" || value === null) continue;
    // An unknown key can be a misplaced value, so only known names are repeated.
    fail(
      isKnownField(name)
        ? `Field \`${name}\` must be a string or null.`
        : "Every field must be a string or null.",
    );
  }
  return {
    ...(Object.hasOwn(input, "name") && { name: parseVaultName(input.name) }),
    fields: fields as Record<string, string | null>,
  };
}

/** Applies a merge document to an item. The result still needs `parseVaultInput`. */
export function mergeVaultInput(item: VaultInput, merge: VaultMerge): VaultInput {
  // Checked here because removing a field the kind does not have would leave no trace.
  const allowed = VAULT_KIND_SPECS[item.kind].fields.map((field) => field.name);
  assertOnlyKeys(merge.fields, allowed, `A ${item.kind} item`);

  const fields = { ...item.fields };
  for (const [name, value] of Object.entries(merge.fields)) {
    if (value === null) delete fields[name];
    else fields[name] = value;
  }
  return { kind: item.kind, name: merge.name ?? item.name, fields };
}

function parseResourceId(value: unknown, key: string): string {
  if (typeof value !== "string" || !RESOURCE_ID.test(value)) fail(`\`${key}\` is not a valid ID.`);
  return value;
}

function parseOptionalName(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_NAME_LENGTH) {
    fail(`\`${key}\` must be a non-empty string of at most ${MAX_NAME_LENGTH} characters.`);
  }
  if (CONTROL_CHARS.test(value) || value.includes("/") || !value.trim()) {
    fail(`\`${key}\` contains unsupported characters.`);
  }
  return value;
}

const LINK_KEYS = [
  "projectId",
  "environmentId",
  "environment",
  "profile",
  "folder",
  "as",
  "field",
  "override",
] as const;

export function parseVaultLink(input: unknown): VaultLink {
  if (!isPlainRecord(input)) fail("Vault link must be an object.");
  assertOnlyKeys(input, LINK_KEYS, "Vault link");

  const projectId = parseResourceId(own(input, "projectId"), "projectId");
  const environmentId = parseResourceId(own(input, "environmentId"), "environmentId");

  const environment = own(input, "environment");
  if (typeof environment !== "string" || !isDevelopmentEnvironment(environment)) {
    fail(`Links are limited to development environments: ${DEVELOPMENT_ENVIRONMENTS.join(", ")}.`);
  }

  const profile = parseOptionalName(own(input, "profile"), "profile");
  if (profile !== undefined && !isProfileName(profile)) fail("Invalid profile name.");
  const folder = parseOptionalName(own(input, "folder"), "folder");
  if (profile !== undefined && folder !== undefined) {
    fail("A link targets either a profile or a folder, not both.");
  }

  const as = own(input, "as");
  if (typeof as !== "string" || !isSafeOutputKey(as)) {
    fail("`as` must be a valid, non-reserved environment variable name.");
  }

  const field = own(input, "field");
  if (typeof field !== "string" || !FIELD_NAME.test(field))
    fail("`field` is not a valid field name.");

  const override = own(input, "override");
  if (typeof override !== "boolean") fail("`override` must be true or false.");

  return {
    projectId,
    environmentId,
    environment,
    ...(profile !== undefined && { profile }),
    ...(folder !== undefined && { folder }),
    as,
    field,
    override,
  };
}

/** Two links collide when they deliver the same output name to the same place. */
export function sameLinkDestination(a: VaultLink, b: VaultLink): boolean {
  return (
    a.projectId === b.projectId &&
    a.environmentId === b.environmentId &&
    (a.profile ?? null) === (b.profile ?? null) &&
    (a.folder?.toLowerCase() ?? null) === (b.folder?.toLowerCase() ?? null) &&
    a.as.toUpperCase() === b.as.toUpperCase()
  );
}

export function describeLinkTarget(
  link: Pick<VaultLink, "environment" | "profile" | "folder">,
): string {
  if (link.profile) return `${link.environment} (profile ${link.profile})`;
  if (link.folder) return `${link.environment}/${link.folder}`;
  return link.environment;
}

const PASSWORD_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~!@#%^*+=";
export const MIN_PASSWORD_LENGTH = 16;
export const MAX_PASSWORD_LENGTH = 128;
export const DEFAULT_PASSWORD_LENGTH = 32;

export function generatePassword(length = DEFAULT_PASSWORD_LENGTH): string {
  if (!Number.isInteger(length) || length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
    fail(
      `Password length must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  const size = PASSWORD_ALPHABET.length;
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % size);
  let result = "";
  const bytes = new Uint8Array(length * 2);
  while (result.length < length) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      result += PASSWORD_ALPHABET[byte % size];
      if (result.length === length) break;
    }
  }
  return result;
}
