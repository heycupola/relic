import { lstatSync, readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";
import { getConfigDir } from "@repo/auth";

/** The socket of Relic Desktop, shared by `relic mcp` (version 1) and the consent client (version 2). */
export const DESKTOP_APPROVAL_DIR_NAME = "desktop";
export const DESKTOP_APPROVAL_SOCKET_NAME = "approval.sock";
export const DESKTOP_APPROVAL_TOKEN_NAME = "token";
export const MAX_DESKTOP_RESPONSE_BYTES = 4 * 1024;
export const DESKTOP_CONNECT_TIMEOUT_MS = 1_500;

export interface DesktopApprovalEndpoint {
  directory: string;
  socketPath: string;
  token: string;
}

/**
 * Always under the config directory, beside the session, with no variable of its own. A caller
 * that moves the whole config directory moves this too, and has to bring a session along.
 */
export function desktopApprovalDirectory(): string {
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
 * ownership, type and permissions. Any mismatch means the desktop app is unavailable.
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

export function connectUnix(socketPath: string, timeoutMs: number): Promise<Socket> {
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

export type DesktopSocketFailure = "timeout" | "closed" | "too-large" | "error" | "cancelled";

/** Why no answer line was read. The callers handle the reasons differently. */
export class DesktopSocketError extends Error {
  constructor(
    message: string,
    readonly reason: DesktopSocketFailure,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "DesktopSocketError";
  }
}

/** Reads one line. Every rejection is a {@link DesktopSocketError}. */
export function readResponseLine(
  socket: Socket,
  maxBytes: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer: Buffer = Buffer.alloc(0);
    let settled = false;
    const finish = (err: DesktopSocketError | null, line?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("end", onClose);
      socket.off("close", onClose);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(line!);
    };
    const timer = setTimeout(
      () => finish(new DesktopSocketError("Relic Desktop did not answer in time", "timeout")),
      Math.max(1, timeoutMs),
    );
    const onData = (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      if (buffer.length > maxBytes)
        return finish(new DesktopSocketError("Relic Desktop response was too large", "too-large"));
      const newline = buffer.indexOf(0x0a);
      if (newline !== -1) finish(null, buffer.subarray(0, newline).toString("utf8"));
    };
    const onError = (err: Error) =>
      finish(new DesktopSocketError(err.message, "error", { cause: err }));
    // "end" as well as "close": when the app goes away while a long request is still being
    // written, Bun 1.3.11 reports the end of its side and neither an error nor a close.
    const onClose = () =>
      finish(new DesktopSocketError("Relic Desktop closed the connection", "closed"));
    const onAbort = () =>
      finish(new DesktopSocketError("approval request was cancelled", "cancelled"));
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("end", onClose);
    socket.once("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}
