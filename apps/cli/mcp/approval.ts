import { closeSync, existsSync, openSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isatty, ReadStream, WriteStream } from "node:tty";
import { isDesktopApprovalAvailable } from "../lib/desktop-socket";
import { PromptBusyError, PromptUnavailableError } from "./approval-errors";
import { leaseDuration } from "../lib/db-lease";
import { createDesktopApprovalPrompt } from "./desktop-approval";
import { AGENT_OUTPUTS, type AgentOutput } from "./policy";
import { TAIL_LINES } from "./run-command";

export { PromptBusyError, PromptUnavailableError } from "./approval-errors";

export const APPROVAL_MODES = ["off", "ask", "session"] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];
/** Policy for the original tool set when the operator doesn't pass `--approval`. */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = "ask";

export const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000;
export const MAX_SESSION_TTL_MS = 15 * 60_000;
export const MAX_SESSION_ENTRIES = 32;
export const MAX_PENDING_APPROVALS = 4;
/** Longer requests are refused rather than shown partially. */
export const MAX_PROMPT_CHARS = 3_000;
const MAX_ANSWER_CHARS = 256;

export const OSASCRIPT_PATH = "/usr/bin/osascript";

export type CredentialSource = "session" | "api-key" | "service-token";

export interface ApprovalRequest {
  command: readonly string[];
  /** Absolute, symlink-resolved directory the command runs in. */
  cwd: string;
  /** Null only for service tokens, whose project is bound server-side. */
  projectId: string | null;
  environment: string;
  folder: string | null;
  scope: string | null;
  /** Present only for reviewed, status-only runs. Never reuse their approvals. */
  keys?: readonly string[];
  credentialSource: CredentialSource;
  allowDangerousEnvDump: boolean;
  timeoutSeconds: number;
  /** Secret key names (never values) that will be injected, when they are known. */
  keyNames?: readonly string[] | null;
  /** From the policy entry: the lifetime of a temporary database role, such as "15m". */
  lease?: string;
  /** From the policy entry: what the agent sees when the command fails. */
  output?: AgentOutput;
}

export type PromptAnswer = "allow-once" | "allow-session" | "deny" | "timeout";

export interface PromptInput {
  text: string;
  allowSession: boolean;
  timeoutMs: number;
  signal: AbortSignal;
  /** Structured snapshot for prompts that render the fields themselves. */
  request?: Readonly<ApprovalRequest>;
  sessionTtlMs?: number;
}

/** A prompt shown to the operator outside the model's input and output. */
export interface ApprovalPrompt {
  readonly kind: string;
  ask(input: PromptInput): Promise<PromptAnswer>;
}

export type ApprovalRefusal =
  | "denied"
  | "timeout"
  | "unavailable"
  | "failed"
  | "busy"
  | "invalid"
  | "cancelled";

export type ApprovalResult =
  | { approved: true; reused: boolean }
  | { approved: false; reason: ApprovalRefusal; message: string };

const REFUSAL_MESSAGES: Record<ApprovalRefusal, string> = {
  denied: "The operator denied this request.",
  timeout: "The operator did not answer the approval prompt in time.",
  unavailable:
    "No trusted local approval prompt is available (Relic Desktop app, macOS dialog or controlling terminal). " +
    "The operator can review the approval setting: https://docs.withrelic.com/development/mcp#require-local-approval.",
  failed: "The approval prompt failed.",
  busy: "Too many approval requests are already waiting for the operator.",
  invalid: "The request cannot be shown to the operator in full.",
  cancelled: "The request was cancelled before it was approved.",
};

function refuse(reason: ApprovalRefusal, detail?: string): ApprovalResult {
  const base = detail ?? REFUSAL_MESSAGES[reason];
  return { approved: false, reason, message: `${base} The command was not run.` };
}

class InvalidRequestError extends Error {}

export function parseApprovalMode(value: unknown): ApprovalMode {
  if (typeof value === "string" && (APPROVAL_MODES as readonly string[]).includes(value)) {
    return value as ApprovalMode;
  }
  const shown = typeof value === "string" ? quoteForDisplay(value) : typeof value;
  throw new Error(`Invalid approval mode ${shown}. Expected one of: ${APPROVAL_MODES.join(", ")}.`);
}

/**
 * Quotes a value so every character is visible: anything outside printable ASCII
 * (control, bidi, zero-width, homoglyph, lone surrogate) becomes an escape.
 */
export function quoteForDisplay(value: string): string {
  let out = "";
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\r") out += "\\r";
    else if (cp >= 0x20 && cp <= 0x7e) out += ch;
    else out += `\\u{${cp.toString(16).toUpperCase().padStart(4, "0")}}`;
  }
  return `"${out}"`;
}

function hasEscapedCharacters(value: string): boolean {
  return /[^\x20-\x7e]/.test(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new InvalidRequestError(`${field} must be a string`);
  return value;
}

function optionalString(value: unknown, field: string): string | null {
  return value == null ? null : requireString(value, field);
}

function optionalKeyNames(value: unknown): readonly string[] | null {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new InvalidRequestError("keyNames must be an array");
  if (value.length > 512) throw new InvalidRequestError("too many key names");
  let total = 0;
  const names = value.map((entry, i) => {
    const name = requireString(entry, `keyNames[${i}]`);
    if (name.length === 0 || name.length > 256) {
      throw new InvalidRequestError(`keyNames[${i}] has an invalid length`);
    }
    total += name.length;
    if (total > 16_384) throw new InvalidRequestError("key names are too long");
    return name;
  });
  return Object.freeze(names);
}

/** Returns a frozen copy so later mutation of the caller's object cannot change what runs. */
export function snapshotRequest(request: ApprovalRequest): Readonly<ApprovalRequest> {
  if (!Array.isArray(request.command) || request.command.length === 0) {
    throw new InvalidRequestError("command must be a non-empty array");
  }
  const command = Object.freeze(
    request.command.map((arg, i) => requireString(arg, `command[${i}]`)),
  );
  const cwd = requireString(request.cwd, "cwd");
  if (!isAbsolute(cwd)) throw new InvalidRequestError("cwd must be absolute");
  const credentialSource = request.credentialSource;
  if (!["session", "api-key", "service-token"].includes(credentialSource)) {
    throw new InvalidRequestError("unknown credential source");
  }
  const projectId = optionalString(request.projectId, "projectId");
  if ((projectId === null) !== (credentialSource === "service-token")) {
    throw new InvalidRequestError("projectId does not match the credential source");
  }
  const environment = requireString(request.environment, "environment");
  if (environment.length === 0) throw new InvalidRequestError("environment is empty");
  const keys = request.keys;
  if (keys !== undefined && (!Array.isArray(keys) || keys.length === 0)) {
    throw new InvalidRequestError("keys must be a non-empty array");
  }
  if (!Number.isFinite(request.timeoutSeconds)) {
    throw new InvalidRequestError("timeoutSeconds must be finite");
  }
  const { lease, output } = request;
  if (lease !== undefined && (typeof lease !== "string" || leaseDuration(lease) === null)) {
    throw new InvalidRequestError("lease must be a duration");
  }
  if (output !== undefined && !AGENT_OUTPUTS.includes(output)) {
    throw new InvalidRequestError("unknown output setting");
  }
  const keyNames = optionalKeyNames(request.keyNames);
  return Object.freeze({
    command,
    cwd,
    projectId,
    environment,
    folder: optionalString(request.folder, "folder"),
    scope: optionalString(request.scope, "scope"),
    ...(keys && { keys: Object.freeze(keys.map((key) => requireString(key, "key"))) }),
    credentialSource,
    allowDangerousEnvDump: request.allowDangerousEnvDump === true,
    timeoutSeconds: request.timeoutSeconds,
    keyNames,
    ...(lease && { lease }),
    ...(output && { output }),
  });
}

/** Session reuse needs a locally known project; service-token projects are resolved remotely. */
export function sessionKey(request: Readonly<ApprovalRequest>): string | null {
  if (request.projectId === null || request.keys) return null;
  return JSON.stringify([
    2,
    request.command,
    request.cwd,
    request.projectId,
    request.environment,
    request.folder,
    request.scope,
    request.credentialSource,
    request.allowDangerousEnvDump,
    request.timeoutSeconds,
    request.keyNames ?? null,
    request.lease ?? null,
    request.output ?? null,
  ]);
}

const CREDENTIAL_LABELS: Record<CredentialSource, string> = {
  session: "Relic login session and stored password",
  "api-key": "RELIC_API_KEY and RELIC_PASSWORD",
  "service-token": "RELIC_SERVICE_TOKEN",
};

/** What reaches the agent. The desktop app says the same, see ApprovalDisplay.outputText. */
export function describeOutput(request: Pick<ApprovalRequest, "keys" | "output">): string {
  if (request.output === "redacted-tail") {
    return (
      `If the command fails, the agent gets the last ${TAIL_LINES} lines of its output. ` +
      "Relic removes the secret values it knows, but can miss a changed one."
    );
  }
  return request.keys
    ? "exit status only. Command output is discarded."
    : "all output. Relic removes the secret values it knows, but can miss a changed one.";
}

export function describeLease(lease: string): string {
  return `${lease}. The PostgreSQL URL is replaced by a temporary role that is dropped when the command ends.`;
}

export interface FormatOptions {
  allowSession: boolean;
  sessionTtlMs: number;
}

export function formatApprovalRequest(
  request: Readonly<ApprovalRequest>,
  options: FormatOptions,
): string {
  const values = [
    ...request.command,
    ...(request.keys ?? []),
    request.cwd,
    request.projectId ?? "",
    request.environment,
    request.folder ?? "",
    request.scope ?? "",
  ];
  const lines = [
    "An AI agent asked Relic to run a command with decrypted secrets.",
    "Nothing has been decrypted yet. Check every field.",
    "",
    `Command (${request.command.length} argument${request.command.length === 1 ? "" : "s"}, exact):`,
    ...request.command.map((arg, i) => `  [${i}] ${quoteForDisplay(arg)}`),
    `Working directory: ${quoteForDisplay(request.cwd)}`,
    `Key names: ${
      request.keyNames == null
        ? "(not listed)"
        : request.keyNames.length === 0
          ? "(none)"
          : request.keyNames.map(quoteForDisplay).join(", ")
    }`,
    `Project ID: ${
      request.projectId === null
        ? "(bound to RELIC_SERVICE_TOKEN, resolved by the server)"
        : quoteForDisplay(request.projectId)
    }`,
    `Environment: ${quoteForDisplay(request.environment)}`,
    `Folder: ${request.folder === null ? (request.keys ? "(root)" : "(all)") : quoteForDisplay(request.folder)}`,
    `Scope: ${request.scope === null ? "(all)" : quoteForDisplay(request.scope)}`,
    ...(request.keys ? [`Only these keys: ${request.keys.map(quoteForDisplay).join(", ")}`] : []),
    ...(request.lease ? [`Database lease: ${describeLease(request.lease)}`] : []),
    `MCP result: ${describeOutput(request)}`,
    `Credentials: ${CREDENTIAL_LABELS[request.credentialSource]}`,
    `Env-dump check: ${
      request.allowDangerousEnvDump
        ? "TURNED OFF by the operator (RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP)"
        : "on"
    }`,
    `Timeout: ${request.timeoutSeconds}s`,
  ];
  if (values.some(hasEscapedCharacters)) {
    lines.push(
      "",
      "WARNING: some values contain non-ASCII or invisible characters, shown as \\u{...}.",
    );
  }
  lines.push(
    "",
    "Approval covers this request, not the code it loads. Scripts, config files and",
    "binaries on PATH can change after you approve. Approval is not a sandbox.",
  );
  if (options.allowSession) {
    const minutes = Math.max(1, Math.round(options.sessionTtlMs / 60_000));
    lines.push(
      `"Allow for session" lets this exact request run again without asking for ${minutes} min.`,
    );
  }
  return lines.join("\n");
}

export interface ApprovalGateOptions {
  mode: ApprovalMode;
  /** Defaults to {@link detectApprovalPrompt}. Null refuses every request. */
  prompt?: ApprovalPrompt | null;
  now?: () => number;
  timeoutMs?: number;
  /** Clamped to {@link MAX_SESSION_TTL_MS}. */
  sessionTtlMs?: number;
  maxSessionEntries?: number;
  maxPending?: number;
}

/**
 * Operator-controlled approval for `run-with-secrets`. The mode is fixed when the server
 * starts; nothing in a tool call can change it. Every failure path refuses.
 */
export class ApprovalGate {
  readonly mode: ApprovalMode;
  private readonly prompt: ApprovalPrompt | null;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly sessionTtlMs: number;
  private readonly maxSessionEntries: number;
  private readonly maxPending: number;
  /** Session key -> approval time. In memory only. */
  private readonly approvals = new Map<string, number>();
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;

  constructor(options: ApprovalGateOptions) {
    this.mode = parseApprovalMode(options.mode);
    this.prompt =
      this.mode === "off"
        ? null
        : options.prompt === undefined
          ? detectApprovalPrompt()
          : options.prompt;
    this.now = options.now ?? Date.now;
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS);
    this.sessionTtlMs = Math.min(
      MAX_SESSION_TTL_MS,
      Math.max(0, options.sessionTtlMs ?? MAX_SESSION_TTL_MS),
    );
    this.maxSessionEntries = Math.max(1, options.maxSessionEntries ?? MAX_SESSION_ENTRIES);
    this.maxPending = Math.max(1, options.maxPending ?? MAX_PENDING_APPROVALS);
  }

  get enabled(): boolean {
    return this.mode !== "off";
  }

  get promptKind(): string | null {
    return this.prompt?.kind ?? null;
  }

  async authorize(request: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalResult> {
    if (!this.enabled) return { approved: true, reused: false };
    try {
      let snapshot: Readonly<ApprovalRequest>;
      try {
        snapshot = snapshotRequest(request);
      } catch (err) {
        if (err instanceof InvalidRequestError) return refuse("invalid");
        throw err;
      }
      if (signal?.aborted) return refuse("cancelled");

      const key = this.mode === "session" ? sessionKey(snapshot) : null;
      if (key !== null && this.isFresh(key)) return { approved: true, reused: true };
      if (!this.prompt) return refuse("unavailable");

      const text = formatApprovalRequest(snapshot, {
        allowSession: key !== null && this.sessionTtlMs > 0,
        sessionTtlMs: this.sessionTtlMs,
      });
      if (text.length > MAX_PROMPT_CHARS) {
        return refuse(
          "invalid",
          `The request is too long to show the operator in full (${text.length} > ${MAX_PROMPT_CHARS} characters).`,
        );
      }
      if (this.pending >= this.maxPending) return refuse("busy");

      this.pending += 1;
      try {
        return await this.serialize(() =>
          this.promptOnce(this.prompt!, text, key, signal, snapshot),
        );
      } finally {
        this.pending -= 1;
      }
    } catch {
      return refuse("failed");
    }
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async promptOnce(
    prompt: ApprovalPrompt,
    text: string,
    key: string | null,
    signal: AbortSignal | undefined,
    snapshot: Readonly<ApprovalRequest>,
  ): Promise<ApprovalResult> {
    if (signal?.aborted) return refuse("cancelled");
    if (key !== null && this.isFresh(key)) return { approved: true, reused: true };

    const allowSession = key !== null && this.sessionTtlMs > 0;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;

    const deadline = new Promise<"timeout" | "cancelled">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
      if (signal) {
        onAbort = () => resolve("cancelled");
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });

    let answer: PromptAnswer | "cancelled";
    try {
      answer = await Promise.race([
        prompt.ask({
          text,
          allowSession,
          timeoutMs: this.timeoutMs,
          signal: controller.signal,
          request: snapshot,
          sessionTtlMs: this.sessionTtlMs,
        }),
        deadline,
      ]);
    } catch (err) {
      return refuse(
        err instanceof PromptUnavailableError
          ? "unavailable"
          : err instanceof PromptBusyError
            ? "busy"
            : "failed",
      );
    } finally {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      controller.abort();
    }

    if (signal?.aborted || answer === "cancelled") return refuse("cancelled");
    switch (answer) {
      case "allow-once":
        return { approved: true, reused: false };
      case "allow-session":
        if (!allowSession || key === null) return refuse("failed");
        this.remember(key);
        return { approved: true, reused: false };
      case "deny":
        return refuse("denied");
      case "timeout":
        return refuse("timeout");
      default:
        return refuse("failed");
    }
  }

  private purgeExpired(now: number): void {
    for (const [key, approvedAt] of this.approvals) {
      if (!this.isFreshAt(approvedAt, now)) this.approvals.delete(key);
    }
  }

  private isFreshAt(approvedAt: number, now: number): boolean {
    return Number.isFinite(now) && now >= approvedAt && now - approvedAt < this.sessionTtlMs;
  }

  private isFresh(key: string): boolean {
    const now = this.now();
    this.purgeExpired(now);
    const approvedAt = this.approvals.get(key);
    return approvedAt !== undefined && this.isFreshAt(approvedAt, now);
  }

  private remember(key: string): void {
    const now = this.now();
    if (!Number.isFinite(now)) return;
    this.purgeExpired(now);
    this.approvals.delete(key);
    while (this.approvals.size >= this.maxSessionEntries) {
      const oldest = this.approvals.keys().next().value;
      if (oldest === undefined) break;
      this.approvals.delete(oldest);
    }
    this.approvals.set(key, now);
  }
}

/**
 * Static JXA run by osascript. The request arrives as JSON on stdin, so nothing is
 * interpolated into code and nothing request-specific appears in process arguments.
 */
export const MACOS_DIALOG_SCRIPT = `ObjC.import("Foundation");
function run() {
  var data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  var input = JSON.parse($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js);
  var app = Application.currentApplication();
  app.includeStandardAdditions = true;
  var buttons = input.allowSession ? ["Deny", "Allow once", "Allow for session"] : ["Deny", "Allow once"];
  try {
    var result = app.displayDialog(String(input.text), {
      withTitle: "Relic: approve command with secrets?",
      buttons: buttons,
      defaultButton: "Deny",
      cancelButton: "Deny",
      withIcon: "caution",
      givingUpAfter: Number(input.seconds)
    });
    if (result.gaveUp) return "TIMEOUT";
    if (result.buttonReturned === "Allow once") return "ALLOW_ONCE";
    if (input.allowSession && result.buttonReturned === "Allow for session") return "ALLOW_SESSION";
    return "DENY";
  } catch (e) {
    return "DENY";
  }
}`;

export type DialogRunner = (
  argv: readonly string[],
  stdin: Uint8Array,
  signal: AbortSignal,
) => Promise<{ exitCode: number | null; stdout: string }>;

const DIALOG_ANSWERS: Record<string, PromptAnswer> = {
  ALLOW_ONCE: "allow-once",
  ALLOW_SESSION: "allow-session",
  DENY: "deny",
  TIMEOUT: "timeout",
};

/** Environment for osascript without any of the server's credentials. */
function dialogEnv(): Record<string, string> {
  const env: Record<string, string> = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  for (const name of ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

const runOsascript: DialogRunner = async (argv, stdin, signal) => {
  const proc = Bun.spawn([...argv], {
    stdin,
    stdout: "pipe",
    stderr: "ignore",
    env: dialogEnv(),
  });
  const kill = () => {
    try {
      proc.kill();
    } catch {
      // already exited
    }
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    return { exitCode: proc.exitCode, stdout: stdout.slice(0, MAX_ANSWER_CHARS) };
  } finally {
    signal.removeEventListener("abort", kill);
  }
};

export function createMacOsPrompt(run: DialogRunner = runOsascript): ApprovalPrompt {
  return {
    kind: "macOS dialog",
    async ask({ text, allowSession, timeoutMs, signal }) {
      const payload = JSON.stringify({
        text,
        allowSession,
        seconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
      });
      const result = await run(
        [OSASCRIPT_PATH, "-l", "JavaScript", "-e", MACOS_DIALOG_SCRIPT],
        new TextEncoder().encode(payload),
        signal,
      );
      if (signal.aborted) return "deny";
      if (result.exitCode !== 0) throw new Error("approval dialog failed");
      const answer = DIALOG_ANSWERS[result.stdout.trim()];
      if (!answer) throw new Error("unexpected approval dialog answer");
      return answer;
    },
  };
}

export interface TerminalIo {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  close(): void;
}

/** Opens the controlling terminal directly; MCP's stdin/stdout carry protocol traffic. */
export function openControllingTerminal(): TerminalIo {
  let readFd: number | undefined;
  let writeFd: number | undefined;
  try {
    readFd = openSync("/dev/tty", "r");
    writeFd = openSync("/dev/tty", "w");
    if (!isatty(readFd) || !isatty(writeFd)) throw new Error("not a terminal");
  } catch {
    if (readFd !== undefined) closeSync(readFd);
    if (writeFd !== undefined) closeSync(writeFd);
    throw new PromptUnavailableError("No controlling terminal is available");
  }
  const input = new ReadStream(readFd);
  const output = new WriteStream(writeFd);
  return {
    input,
    output,
    close() {
      input.destroy();
      output.destroy();
    },
  };
}

export function isTerminalAvailable(open: () => TerminalIo = openControllingTerminal): boolean {
  try {
    open().close();
    return true;
  } catch {
    return false;
  }
}

export function createTerminalPrompt(
  open: () => TerminalIo = openControllingTerminal,
): ApprovalPrompt {
  return {
    kind: "terminal",
    ask({ text, allowSession, signal }) {
      const io = open();
      return new Promise<PromptAnswer>((resolve) => {
        let buffer = "";
        let settled = false;
        const finish = (answer: PromptAnswer) => {
          if (settled) return;
          settled = true;
          io.input.removeListener("data", onData);
          io.input.removeListener("end", onEnd);
          io.input.removeListener("error", onEnd);
          signal.removeEventListener("abort", onAbort);
          io.close();
          resolve(answer);
        };
        const onData = (chunk: Buffer | string) => {
          buffer += chunk.toString();
          const newline = buffer.indexOf("\n");
          if (newline === -1) {
            if (buffer.length > MAX_ANSWER_CHARS) finish("deny");
            return;
          }
          const reply = buffer.slice(0, newline).trim().toLowerCase();
          if (reply === "allow") finish("allow-once");
          else if (allowSession && reply === "session") finish("allow-session");
          else finish("deny");
        };
        const onEnd = () => finish("deny");
        const onAbort = () => finish("deny");

        if (signal.aborted) return finish("deny");
        signal.addEventListener("abort", onAbort, { once: true });
        io.input.on("data", onData);
        io.input.on("end", onEnd);
        io.input.on("error", onEnd);
        const choices = allowSession
          ? 'Type "allow" to run once, "session" to allow for this session; anything else denies: '
          : 'Type "allow" to run once; anything else denies: ';
        io.output.write(`\n=== Relic MCP approval ===\n${text}\n\n${choices}`);
      });
    },
  };
}

export interface DetectOptions {
  platform?: NodeJS.Platform;
  hasOsascript?: () => boolean;
  terminalAvailable?: () => boolean;
  desktopAvailable?: () => boolean;
  desktopDirectory?: string;
}

/**
 * macOS asks the Relic Desktop app when it is running, then falls back to the system dialog.
 * Other POSIX systems need a controlling terminal; else none.
 */
export function detectApprovalPrompt(options: DetectOptions = {}): ApprovalPrompt | null {
  const platform = options.platform ?? process.platform;
  if (platform === "darwin") {
    const hasOsascript = options.hasOsascript ?? (() => existsSync(OSASCRIPT_PATH));
    const fallback = hasOsascript() ? createMacOsPrompt() : null;
    const desktopAvailable =
      options.desktopAvailable ?? (() => isDesktopApprovalAvailable(options.desktopDirectory));
    if (!desktopAvailable() && !fallback) return null;
    return createDesktopApprovalPrompt({
      fallback,
      directory: options.desktopDirectory,
      available: desktopAvailable,
    });
  }
  if (platform === "win32") return null;
  const terminalAvailable = options.terminalAvailable ?? (() => isTerminalAvailable());
  return terminalAvailable() ? createTerminalPrompt() : null;
}
