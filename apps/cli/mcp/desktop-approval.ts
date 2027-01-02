import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Socket } from "node:net";
import {
  connectUnix,
  DESKTOP_CONNECT_TIMEOUT_MS,
  desktopApprovalDirectory,
  DesktopSocketError,
  inspectDesktopApprovalEndpoint,
  isDesktopApprovalAvailable,
  MAX_DESKTOP_RESPONSE_BYTES,
  readResponseLine,
} from "../lib/desktop-socket";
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
/**
 * Requests with a lease or an output setting. An app that doesn't know this version closes the
 * connection without showing anything, so nobody approves a setting they did not see. Version 2
 * is taken by consent messages.
 */
export const DESKTOP_SETTINGS_PROTOCOL_VERSION = 3;
/** Job passes. They have a version of their own, so an older app closes the connection too. */
export const DESKTOP_PASS_PROTOCOL_VERSION = 4;
export const MAX_DESKTOP_MESSAGE_BYTES = 64 * 1024;
export const DESKTOP_RESPONSE_GRACE_MS = 2_000;

/** MAC input must match ApprovalProtocol.swift exactly. */
export function desktopApprovalMac(
  token: string,
  id: string,
  decision: string,
  version = DESKTOP_APPROVAL_PROTOCOL_VERSION,
): string {
  return createHmac("sha256", token)
    .update(`relic-desktop-approval-v${version}\n${id}\n${decision}`)
    .digest("hex");
}

const DECISIONS: Record<string, PromptAnswer> = {
  "allow-once": "allow-once",
  "allow-session": "allow-session",
  deny: "deny",
  timeout: "timeout",
};

function protocolVersion({ request, pass }: PromptInput): number {
  if (pass) return DESKTOP_PASS_PROTOCOL_VERSION;
  return request?.lease || request?.output
    ? DESKTOP_SETTINGS_PROTOCOL_VERSION
    : DESKTOP_APPROVAL_PROTOCOL_VERSION;
}

function desktopPassPayload(input: PromptInput, id: string, token: string) {
  const pass = input.pass!;
  return {
    v: DESKTOP_PASS_PROTOCOL_VERSION,
    type: "pass",
    id,
    token,
    pass: {
      cwd: pass.cwd,
      projectId: pass.projectId,
      commands: pass.entries.map(({ command, environment, keys, lease, output }) => ({
        command,
        environment,
        keys,
        ...(lease && { lease }),
        ...(output && { output }),
      })),
      minutes: pass.minutes,
      runs: pass.runs,
      endsOnSleep: pass.endsOnSleep,
      reviewed: pass.reviewed,
      timeoutMs: input.timeoutMs,
    },
  };
}

function desktopRequestPayload(input: PromptInput, id: string, token: string) {
  if (input.pass) return desktopPassPayload(input, id, token);
  const request = input.request!;
  return {
    v: protocolVersion(input),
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
      // Set only for reviewed, status-only runs. The app needs it to show the same facts.
      ...(request.keys && { keys: [...request.keys] }),
      ...(request.lease && { lease: request.lease }),
      ...(request.output && { output: request.output }),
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
      if (!input.request && !input.pass) return fallbackOrUnavailable(input);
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
        const isOldApp =
          protocolVersion(input) !== DESKTOP_APPROVAL_PROTOCOL_VERSION &&
          err instanceof DesktopSocketError &&
          err.reason === "closed";
        if (isOldApp) return fallbackOrUnavailable(input);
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
        message.v !== protocolVersion(input) ||
        message.type !== "decision" ||
        message.id !== id ||
        typeof decision !== "string" ||
        typeof mac !== "string"
      ) {
        throw new Error("Relic Desktop sent an unexpected approval response");
      }
      const expected = Buffer.from(
        desktopApprovalMac(endpoint.token, id, decision, protocolVersion(input)),
        "hex",
      );
      const received = Buffer.from(mac, "hex");
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        throw new Error("Relic Desktop approval response failed authentication");
      }
      if (decision === "busy") throw new PromptBusyError();
      if (decision === "invalid") throw new Error("Relic Desktop refused to show the request");
      const answer = DECISIONS[decision];
      if (!answer || (input.pass && answer === "allow-session")) {
        throw new Error("Relic Desktop sent an unknown approval decision");
      }
      return answer;
    },
  };
}
