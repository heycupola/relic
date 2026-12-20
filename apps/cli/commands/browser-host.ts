// Chrome native messaging host for the Relic browser extension.
// stdout is the protocol channel: nothing else may be written to it.

export const NATIVE_HOST_NAME = "com.withrelic.browser_host";
export const ALLOWED_EXTENSION_ID_ENV = "RELIC_BROWSER_EXTENSION_ID";
export const SAVE_METHOD = "vault.save";
export const MAX_MESSAGE_BYTES = 16 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;

const FRAME_HEADER_BYTES = 4;
const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;
const PARENT_WINDOW_ARG_PATTERN = /^--parent-window=\d{1,20}$/;
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// oxlint-disable-next-line no-control-regex
const NUL_CHAR = /\u0000/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const LIMITS = {
  name: 128,
  value: 8192,
  username: 512,
  password: 4096,
  url: 2048,
} as const;

export type VaultInput =
  | { kind: "api"; name: string; fields: { value: string } }
  | {
      kind: "login";
      name: string;
      fields: { username: string; password: string; url?: string };
    };

export type BrowserHostErrorCode =
  | "origin_not_allowed"
  | "invalid_frame"
  | "message_too_large"
  | "invalid_message"
  | "timeout"
  | "save_failed";

export type BrowserHostResponse = { ok: true } | { ok: false; error: BrowserHostErrorCode };

export class BrowserHostError extends Error {
  constructor(readonly code: BrowserHostErrorCode) {
    super(code);
    this.name = "BrowserHostError";
  }
}

export function encodeFrame(message: BrowserHostResponse): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(message));
  const frame = new Uint8Array(FRAME_HEADER_BYTES + payload.length);
  new DataView(frame.buffer).setUint32(0, payload.length, true);
  frame.set(payload, FRAME_HEADER_BYTES);
  return frame;
}

export interface ReadFrameOptions {
  maxBytes?: number;
  timeoutMs?: number;
}

/**
 * Reads exactly one little-endian length-prefixed frame. Rejects empty,
 * oversized, truncated, or trailing data instead of waiting for more.
 */
export async function readSingleFrame(
  source: AsyncIterable<Uint8Array>,
  { maxBytes = MAX_MESSAGE_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS }: ReadFrameOptions = {},
): Promise<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  const buffer = new Uint8Array(FRAME_HEADER_BYTES + maxBytes);
  let received = 0;
  let overflowed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BrowserHostError("timeout")), timeoutMs);
  });

  try {
    while (true) {
      const next = await Promise.race([iterator.next(), timeout]);
      if (next.done) throw new BrowserHostError("invalid_frame");
      const chunk = next.value;
      if (!(chunk instanceof Uint8Array)) throw new BrowserHostError("invalid_frame");

      const writable = Math.min(chunk.length, buffer.length - received);
      buffer.set(chunk.subarray(0, writable), received);
      received += writable;
      if (writable < chunk.length) overflowed = true;

      if (received < FRAME_HEADER_BYTES) continue;
      const length = new DataView(buffer.buffer).getUint32(0, true);
      if (length === 0) throw new BrowserHostError("invalid_frame");
      if (length > maxBytes) throw new BrowserHostError("message_too_large");

      const total = FRAME_HEADER_BYTES + length;
      if (overflowed || received > total) throw new BrowserHostError("invalid_frame");
      if (received === total) return buffer.slice(FRAME_HEADER_BYTES, total);
    }
  } finally {
    clearTimeout(timer);
    Promise.resolve(iterator.return?.()).catch(() => {});
  }
}

export function resolveAllowedOrigin(extensionId: string | undefined): string | null {
  if (typeof extensionId !== "string" || !EXTENSION_ID_PATTERN.test(extensionId)) return null;
  return `chrome-extension://${extensionId}/`;
}

/**
 * Chrome passes the caller origin first; on Windows it may append
 * `--parent-window=<handle>`. Anything else is rejected.
 */
export function isAllowedInvocation(
  args: readonly string[],
  allowedOrigin: string | null,
): boolean {
  if (!allowedOrigin) return false;
  if (args.length < 1 || args.length > 2) return false;
  if (args[0] !== allowedOrigin) return false;
  if (args.length === 2 && !PARENT_WINDOW_ARG_PATTERN.test(args[1] ?? "")) return false;
  return true;
}

function invalid(): never {
  throw new BrowserHostError("invalid_message");
}

function asPlainObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  if (Object.getPrototypeOf(value) !== Object.prototype) invalid();
  return value as Record<string, unknown>;
}

function assertExactKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): void {
  const keys = Object.keys(record);
  for (const key of required) if (!Object.hasOwn(record, key)) invalid();
  for (const key of keys) if (!required.includes(key) && !optional.includes(key)) invalid();
}

function readString(
  value: unknown,
  maxLength: number,
  { allowControl }: { allowControl: boolean },
): string {
  if (typeof value !== "string") invalid();
  if (value.length === 0 || value.length > maxLength) invalid();
  if (value.trim().length === 0) invalid();
  if (LONE_SURROGATE.test(value)) invalid();
  if (allowControl ? NUL_CHAR.test(value) : CONTROL_CHARS.test(value)) invalid();
  return value;
}

function readUrl(value: unknown): string {
  const url = readString(value, LIMITS.url, { allowControl: false });
  if (url !== url.trim()) invalid();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    invalid();
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") invalid();
  if (parsed.username || parsed.password) invalid();
  return url;
}

function readName(value: unknown): string {
  const name = readString(value, LIMITS.name, { allowControl: false });
  if (name !== name.trim()) invalid();
  return name;
}

/** Strictly validates the single save request and returns a fresh VaultInput. */
export function parseSaveRequest(payload: Uint8Array): VaultInput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(payload),
    );
  } catch {
    invalid();
  }

  const message = asPlainObject(parsed);
  assertExactKeys(message, ["method", "item"]);
  if (message.method !== SAVE_METHOD) invalid();

  const item = asPlainObject(message.item);
  assertExactKeys(item, ["kind", "name", "fields"]);
  const name = readName(item.name);
  const fields = asPlainObject(item.fields);

  if (item.kind === "api") {
    assertExactKeys(fields, ["value"]);
    return {
      kind: "api",
      name,
      fields: { value: readString(fields.value, LIMITS.value, { allowControl: true }) },
    };
  }

  if (item.kind === "login") {
    assertExactKeys(fields, ["username", "password"], ["url"]);
    const username = readString(fields.username, LIMITS.username, { allowControl: false });
    const password = readString(fields.password, LIMITS.password, { allowControl: true });
    if (fields.url === undefined) {
      return { kind: "login", name, fields: { username, password } };
    }
    return { kind: "login", name, fields: { username, password, url: readUrl(fields.url) } };
  }

  invalid();
}

export interface BrowserHostDeps {
  input: AsyncIterable<Uint8Array>;
  allowedExtensionId: string | undefined;
  save: (input: VaultInput) => Promise<unknown>;
  maxBytes?: number;
  timeoutMs?: number;
}

export async function handleBrowserHost(
  args: readonly string[],
  deps: BrowserHostDeps,
): Promise<BrowserHostResponse> {
  if (!isAllowedInvocation(args, resolveAllowedOrigin(deps.allowedExtensionId))) {
    return { ok: false, error: "origin_not_allowed" };
  }

  let input: VaultInput;
  try {
    const payload = await readSingleFrame(deps.input, {
      maxBytes: deps.maxBytes,
      timeoutMs: deps.timeoutMs,
    });
    input = parseSaveRequest(payload);
  } catch (error) {
    return { ok: false, error: error instanceof BrowserHostError ? error.code : "invalid_message" };
  }

  try {
    await deps.save(input);
  } catch {
    return { ok: false, error: "save_failed" };
  }
  return { ok: true };
}

function writeStdout(bytes: Uint8Array): Promise<void> {
  return new Promise((resolve) => {
    process.stdout.write(bytes, () => resolve());
  });
}

/** Entry point for `relic browser-host <origin> [--parent-window=<n>]`. */
export async function runBrowserHost(args: string[]): Promise<void> {
  let response: BrowserHostResponse;
  try {
    response = await handleBrowserHost(args, {
      input: process.stdin,
      allowedExtensionId: process.env[ALLOWED_EXTENSION_ID_ENV],
      save: async (item) => {
        const { createVaultItem } = await import("../lib/vault-store");
        await createVaultItem(item);
      },
    });
  } catch {
    response = { ok: false, error: "save_failed" };
  }
  if (!response.ok) process.exitCode = 1;
  await writeStdout(encodeFrame(response));
}
