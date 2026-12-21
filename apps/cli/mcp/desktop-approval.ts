import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";
import { getConfigDir } from "@repo/auth";
import type { ApprovalPrompt, PromptAnswer, PromptInput } from "./approval";
import { PromptBusyError, PromptUnavailableError } from "./approval-errors";

/**
 * Local approval channel to Relic Desktop (apps/desktop).
 *
 * The app listens on a Unix socket inside a 0700 directory owned by the user and writes a
 * random per-launch token there with mode 0600. Every request carries the token; every
 * decision carries an HMAC over the request id and decision, so a process that only knows
 * the socket path cannot approve a request. If the app is not running (or its directory or
 * socket is missing or unsafe), the prompt falls back to the previous local prompt.
 */
export const DESKTOP_APPROVAL_PROTOCOL_VERSION = 1;
export const DESKTOP_APPROVAL_DIR_NAME = "desktop";
export const DESKTOP_APPROVAL_SOCKET_NAME = "approval.sock";
export const DESKTOP_APPROVAL_TOKEN_NAME = "token";
export const MAX_DESKTOP_MESSAGE_BYTES = 64 * 1024;
export const MAX_DESKTOP_RESPONSE_BYTES = 4 * 1024;
export const DESKTOP_CONNECT_TIMEOUT_MS = 1_500;
export const DESKTOP_RESPONSE_GRACE_MS = 2_000;

export interface DesktopApprovalEndpoint {
  directory: string;
  socketPath: string;
  token: string;
}

/** MAC input must match ApprovalProtocol.swift exactly. */
export function desktopApprovalMac(token: string, id: string, decision: string): string {
  return createHmac("sha256", token)
    .update(`relic-desktop-approval-v1\n${id}\n${decision}`)
    .digest("hex");
}

/** Directory shared with the desktop app: ~/.config/relic/desktop (or RELIC_DESKTOP_APPROVAL_DIR). */
export function desktopApprovalDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.RELIC_DESKTOP_APPROVAL_DIR;
  if (override) return override;
  return join(getConfigDir(), DESKTOP_APPROVAL_DIR_NAME);
}

function currentUid(): number | null {
  return typeof process.getuid === "function" ? process.getuid() : null;
}

function isOwnedPrivate(info: { uid: number; mode: number }, kind: "dir" | "file"): boolean {
  const uid = currentUid();
  if (uid !== null && info.uid !== uid) return false;
  if ((info.mode & 0o077) !== 0) return false;
  return kind === "dir" ? (info.mode & 0o170000) === 0o040000 : (info.mode & 0o170000) === 0o100000;
}

/**
 * Returns the live endpoint only when the directory, socket and token have the expected
 * ownership, type and permissions. Any mismatch means the desktop app is unavailable and
 * the caller falls back to the normal local prompt.
 */
export function inspectDesktopApprovalEndpoint(
  directory: string = desktopApprovalDirectory(),
): DesktopApprovalEndpoint | null {
  const socketPath = join(directory, DESKTOP_APPROVAL_SOCKET_NAME);
  const tokenPath = join(directory, DESKTOP_APPROVAL_TOKEN_NAME);
  try {
    const dir = lstatSync(directory);
    if (!isOwnedPrivate(dir, "dir")) return null;
    const socket = lstatSync(socketPath);
    if ((socket.mode & 0o170000) !== 0o140000) return null;
    if (currentUid() !== null && socket.uid !== currentUid()) return null;
    const tokenFile = lstatSync(tokenPath);
    if (!isOwnedPrivate(tokenFile, "file")) return null;
    if (tokenFile.size > 256) return null;
    const token = readFileSync(tokenPath, "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    return { directory, socketPath, token };
  } catch {
    return null;
  }
}

export function isDesktopApprovalAvailable(directory?: string): boolean {
  return inspectDesktopApprovalEndpoint(directory) !== null;
}

function connectUnix(socketPath: string, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("error", onError);
      if (err) {
        socket.on("error", () => undefined);
        socket.destroy();
        reject(err);
      } else {
        resolve(socket);
      }
    };
    const onConnect = () => finish();
    const onError = (err: Error) => finish(err);
    const timer = setTimeout(
      () => finish(new Error("timed out connecting to Relic Desktop")),
      timeoutMs,
    );
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

function readResponseLine(
  socket: Socket,
  maxBytes: number,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer: Buffer = Buffer.alloc(0);
    let settled = false;
    const finish = (err: Error | null, line?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(line!);
    };
    const timer = setTimeout(
      () => finish(new Error("Relic Desktop did not answer in time")),
      Math.max(1, timeoutMs),
    );
    const onData = (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      if (buffer.length > maxBytes)
        return finish(new Error("Relic Desktop response was too large"));
      const newline = buffer.indexOf(0x0a);
      if (newline !== -1) finish(null, buffer.subarray(0, newline).toString("utf8"));
    };
    const onError = (err: Error) => finish(err);
    const onClose = () => finish(new Error("Relic Desktop closed the connection"));
    const onAbort = () => finish(new Error("approval request was cancelled"));
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

const DECISIONS: Record<string, PromptAnswer> = {
  "allow-once": "allow-once",
  "allow-session": "allow-session",
  deny: "deny",
  timeout: "timeout",
};

function desktopRequestPayload(input: PromptInput, id: string, token: string) {
  const request = input.request!;
  return {
    v: DESKTOP_APPROVAL_PROTOCOL_VERSION,
    type: "approval",
    id,
    token,
    request: {
      command: [...request.command],
      cwd: request.cwd,
      projectId: request.projectId,
      environment: request.environment,
      folder: request.folder,
      scope: request.scope,
      credentialSource: request.credentialSource,
      allowDangerousEnvDump: request.allowDangerousEnvDump,
      timeoutSeconds: request.timeoutSeconds,
      keyNames: request.keyNames ?? null,
      allowSession: input.allowSession,
      sessionTtlMs: input.sessionTtlMs ?? 0,
      timeoutMs: input.timeoutMs,
    },
  };
}

export interface DesktopApprovalPromptOptions {
  /** Prompt used when the desktop app is not running. Null means refuse as unavailable. */
  fallback?: ApprovalPrompt | null;
  directory?: string;
  /** Override for tests; defaults to checking the endpoint files. */
  available?: () => boolean;
  connectTimeoutMs?: number;
}

export function createDesktopApprovalPrompt(
  options: DesktopApprovalPromptOptions = {},
): ApprovalPrompt {
  const directory = options.directory ?? desktopApprovalDirectory();
  const isAvailable = options.available ?? (() => isDesktopApprovalAvailable(directory));
  const connectTimeoutMs = options.connectTimeoutMs ?? DESKTOP_CONNECT_TIMEOUT_MS;

  const fallbackOrUnavailable = (input: PromptInput): Promise<PromptAnswer> => {
    if (options.fallback) return options.fallback.ask(input);
    throw new PromptUnavailableError(
      "Relic Desktop is not running and no local fallback prompt is available",
    );
  };

  return {
    get kind() {
      if (isAvailable()) return "desktop app";
      return options.fallback?.kind ?? "desktop app";
    },
    async ask(input) {
      if (!input.request) return fallbackOrUnavailable(input);
      const endpoint = inspectDesktopApprovalEndpoint(directory);
      if (!endpoint) return fallbackOrUnavailable(input);

      let socket: Socket;
      try {
        socket = await connectUnix(endpoint.socketPath, connectTimeoutMs);
      } catch {
        // The app may have quit between the file check and connect; fall back safely.
        return fallbackOrUnavailable(input);
      }
      // Keep a listener so a reset after the decision cannot become an unhandled error.
      socket.on("error", () => undefined);

      const id = randomBytes(16).toString("hex");
      const line = `${JSON.stringify(desktopRequestPayload(input, id, endpoint.token))}\n`;
      if (Buffer.byteLength(line) > MAX_DESKTOP_MESSAGE_BYTES) {
        socket.destroy();
        throw new Error("The approval request is too large to send to Relic Desktop");
      }

      const response = readResponseLine(
        socket,
        MAX_DESKTOP_RESPONSE_BYTES,
        input.timeoutMs + DESKTOP_RESPONSE_GRACE_MS,
        input.signal,
      );
      socket.write(line);

      let raw: string;
      try {
        raw = await response;
      } catch (err) {
        socket.destroy();
        if (input.signal?.aborted) return "deny";
        throw err;
      }
      socket.end();
      socket.destroy();
      if (input.signal?.aborted) return "deny";

      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
        message = parsed as Record<string, unknown>;
      } catch {
        throw new Error("Relic Desktop sent an unreadable approval response");
      }
      const decision = message.decision;
      const mac = message.mac;
      if (
        message.v !== DESKTOP_APPROVAL_PROTOCOL_VERSION ||
        message.type !== "decision" ||
        message.id !== id ||
        typeof decision !== "string" ||
        typeof mac !== "string"
      ) {
        throw new Error("Relic Desktop sent an unexpected approval response");
      }
      const expected = Buffer.from(desktopApprovalMac(endpoint.token, id, decision), "hex");
      const received = Buffer.from(mac, "hex");
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        throw new Error("Relic Desktop approval response failed authentication");
      }
      if (decision === "busy") throw new PromptBusyError();
      if (decision === "invalid") throw new Error("Relic Desktop refused to show the request");
      const answer = DECISIONS[decision];
      if (!answer) throw new Error("Relic Desktop sent an unknown approval decision");
      return answer;
    },
  };
}
