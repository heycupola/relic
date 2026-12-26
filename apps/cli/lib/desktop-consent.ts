import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Socket } from "node:net";
import {
  connectUnix,
  DESKTOP_CONNECT_TIMEOUT_MS,
  type DesktopApprovalEndpoint,
  desktopApprovalDirectory,
  DesktopSocketError,
  inspectDesktopApprovalEndpoint,
  MAX_DESKTOP_RESPONSE_BYTES,
  readResponseLine,
} from "./desktop-socket";
import type { JsonErrorCode } from "./json";
import { stdinChunks } from "./stdin";

export const DESKTOP_CONSENT_PROTOCOL_VERSION = 2;
export const MAX_CONSENT_MESSAGE_BYTES = 1024 * 1024;
export const MAX_TICKET_INPUT_BYTES = 4 * 1024;
export const CONSENT_ANSWER_TIMEOUT_MS = 5_000;

const HEX_64 = /^[0-9a-f]{64}$/;

/** What the person approved in the app. `kind` names the action; the rest are its facts. */
export type ConsentAction = { kind: string } & Record<string, unknown>;

/** A refusal of the desktop path. `code` is the `--json` error code. */
export class DesktopConsentError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode,
  ) {
    super(message);
    this.name = "DesktopConsentError";
  }
}

// Fixed texts, so that no ticket, token, action or answer can reach a message.
const unavailable = () =>
  new DesktopConsentError(
    "Relic Desktop can't be reached. Open the app and try again.",
    "desktop_unavailable",
  );
const unsupported = () =>
  new DesktopConsentError(
    "This version of Relic Desktop can't confirm this action. Update the app.",
    "desktop_unsupported",
  );
const unverified = () =>
  new DesktopConsentError(
    "Relic Desktop's answer could not be verified. Nothing was done.",
    "approval_failed",
  );
const invalidOption = (message: string) => new DesktopConsentError(message, "invalid_option");
const invalidTicket = () =>
  invalidOption("--stdin needs the ticket document from Relic Desktop, and nothing else.");

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** HMAC inputs, exactly as the desktop app builds them. `action` is the JSON text that is sent. */
export function consentAuth(token: string, id: string, action: string, ticket: string): string {
  return createHmac("sha256", token)
    .update(`relic-desktop-consent-v2\nrequest\n${id}\n${sha256(action)}\n${sha256(ticket)}`)
    .digest("hex");
}

export function consentMac(token: string, id: string, action: string, decision: string): string {
  return createHmac("sha256", token)
    .update(`relic-desktop-consent-v2\ndecision\n${id}\n${sha256(action)}\n${decision}`)
    .digest("hex");
}

export interface DesktopFlags {
  desktop?: boolean;
  review?: boolean;
  stdin?: boolean;
  json?: boolean;
}

/**
 * Checks the combination of flags and returns the mode. These commands print JSON only for the
 * app, so `--json` alone is refused too. `offersReview` is false for a command without `--review`.
 */
export function desktopMode(
  flags: DesktopFlags,
  offersReview = true,
): "terminal" | "review" | "desktop" {
  if (flags.review && flags.desktop) {
    throw invalidOption("--review and --desktop can't be used together.");
  }
  if (flags.stdin && !flags.desktop) throw invalidOption("--stdin needs --desktop.");
  if (!flags.review && !flags.desktop) {
    if (flags.json) {
      throw invalidOption(`--json needs ${offersReview ? "--review or --desktop" : "--desktop"}.`);
    }
    return "terminal";
  }
  if (!flags.json) {
    throw invalidOption(`${flags.review ? "--review" : "--desktop"} needs --json.`);
  }
  if (flags.review) return "review";
  if (!flags.stdin) {
    throw new DesktopConsentError(
      "--desktop needs --stdin with the ticket from Relic Desktop.",
      "approval_required",
    );
  }
  return "desktop";
}

/**
 * The mode for a command that printed JSON before it needed a person. `--json` alone was a valid
 * call then, so it is answered as a request that came without consent, not as a wrong option.
 * `what` starts both sentences, for example "Removing protection".
 */
export function guardedMode(flags: DesktopFlags, what: string): "terminal" | "review" | "desktop" {
  if (flags.json && !flags.review && !flags.desktop && !flags.stdin) {
    throw new DesktopConsentError(
      `${what} needs a person. Run this command in a terminal, or confirm it in Relic Desktop.`,
      "approval_required",
    );
  }
  return desktopMode(flags);
}

/** What a guarded command says in a shell without a person: a pipe, a script or CI. */
export function needsTerminalMessage(what: string): string {
  return `${what} needs a person at an interactive terminal. Run this command yourself, or confirm it in Relic Desktop.`;
}

/** Mirrors `isCiEnvironment` in commands/run.ts, which would pull the whole `run` command in here. */
const CI_VARIABLES = [
  "CI",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CIRCLECI",
  "JENKINS_URL",
  "BUILDKITE",
] as const;

/** True in a CI job, where no person can answer. */
export function isCi(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_VARIABLES.some((name) => !!env[name]);
}

/** `--desktop` needs a person at this computer and their own login. */
export function assertDesktopAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (isCi(env)) throw invalidOption("--desktop can't be used in CI.");
  if (env.RELIC_API_KEY || env.RELIC_SERVICE_TOKEN) {
    throw invalidOption("--desktop can't be used with RELIC_API_KEY or RELIC_SERVICE_TOKEN.");
  }
}

type TicketInput = { isTTY?: boolean } & AsyncIterable<Uint8Array | string>;

function standardInput(): TicketInput {
  return {
    isTTY: !!process.stdin.isTTY,
    [Symbol.asyncIterator]: () => stdinChunks()[Symbol.asyncIterator](),
  };
}

/** Reads `{"ticket":"<64 hex>"}` from stdin. */
export async function readTicket(stdin: TicketInput = standardInput()): Promise<string> {
  if (stdin.isTTY) throw invalidTicket();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stdin) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += bytes.byteLength;
    if (total > MAX_TICKET_INPUT_BYTES) throw invalidTicket();
    chunks.push(bytes);
  }
  // A pattern, because JSON.parse would accept a repeated field.
  const match =
    /^[ \t\r\n]*\{[ \t\r\n]*"ticket"[ \t\r\n]*:[ \t\r\n]*"([0-9a-f]{64})"[ \t\r\n]*\}[ \t\r\n]*$/.exec(
      Buffer.concat(chunks).toString("utf8"),
    );
  if (!match) throw invalidTicket();
  return match[1]!;
}

export interface ConsentOptions {
  /** For tests. The default is the app's directory under the config directory. */
  directory?: string;
  platform?: NodeJS.Platform;
  connectTimeoutMs?: number;
  answerTimeoutMs?: number;
}

/** The decision of an authentic answer. The MAC is checked first, for refusals too. */
function verifiedDecision(raw: string, token: string, id: string, action: string): string {
  let answer: Record<string, unknown> | null;
  try {
    answer = JSON.parse(raw);
  } catch {
    throw unverified();
  }
  if (
    typeof answer !== "object" ||
    answer === null ||
    answer.v !== DESKTOP_CONSENT_PROTOCOL_VERSION ||
    answer.type !== "consent-decision" ||
    answer.id !== id ||
    typeof answer.decision !== "string" ||
    typeof answer.mac !== "string" ||
    !HEX_64.test(answer.mac)
  ) {
    throw unverified();
  }
  const expected = Buffer.from(consentMac(token, id, action, answer.decision), "hex");
  if (!timingSafeEqual(Buffer.from(answer.mac, "hex"), expected)) throw unverified();
  return answer.decision;
}

/** Sends one request. Null means that the app closed the connection without an answer. */
async function askOnce(
  endpoint: DesktopApprovalEndpoint,
  action: string,
  ticket: string,
  options: ConsentOptions,
): Promise<string | null> {
  const id = randomBytes(16).toString("hex");
  const auth = consentAuth(endpoint.token, id, action, ticket);
  const line = `${JSON.stringify({
    v: DESKTOP_CONSENT_PROTOCOL_VERSION,
    type: "consent",
    id,
    action,
    ticket,
    auth,
  })}\n`;
  if (Buffer.byteLength(line) > MAX_CONSENT_MESSAGE_BYTES) {
    throw new DesktopConsentError(
      "This action is too large to confirm in Relic Desktop. Nothing was done.",
      "approval_failed",
    );
  }

  let socket: Socket;
  try {
    socket = await connectUnix(
      endpoint.socketPath,
      options.connectTimeoutMs ?? DESKTOP_CONNECT_TIMEOUT_MS,
    );
  } catch {
    throw unavailable();
  }
  // Keep a listener so a reset after the answer cannot become an unhandled error.
  socket.on("error", () => undefined);

  let raw: string;
  try {
    const response = readResponseLine(
      socket,
      MAX_DESKTOP_RESPONSE_BYTES,
      options.answerTimeoutMs ?? CONSENT_ANSWER_TIMEOUT_MS,
    );
    socket.write(line);
    raw = await response;
  } catch (err) {
    const reason = err instanceof DesktopSocketError ? err.reason : undefined;
    // An app that closes before it read the whole line shows up as a reset or a broken pipe.
    if (reason === "closed" || reason === "error") return null;
    throw reason === "timeout" ? unavailable() : unverified();
  } finally {
    socket.destroy();
  }
  return verifiedDecision(raw, endpoint.token, id, action);
}

/** After a close without an answer: a new token means that the app restarted, so ask it once more. */
function endpointAfterClose(
  directory: string,
  previous: DesktopApprovalEndpoint,
): DesktopApprovalEndpoint {
  const current = inspectDesktopApprovalEndpoint(directory);
  if (!current) throw unavailable();
  if (current.token === previous.token) throw unsupported();
  return current;
}

/**
 * Asks Relic Desktop whether this process holds a ticket for exactly this action. Resolves when
 * the app approved. Throws DesktopConsentError otherwise. Never falls back to a prompt, a dialog
 * or a terminal.
 */
export async function requestDesktopConsent(
  action: ConsentAction,
  ticket: string,
  options: ConsentOptions = {},
): Promise<void> {
  if ((options.platform ?? process.platform) !== "darwin") {
    throw new DesktopConsentError(
      "This needs Relic Desktop, which runs on macOS.",
      "desktop_unavailable",
    );
  }
  const directory = options.directory ?? desktopApprovalDirectory();
  const endpoint = inspectDesktopApprovalEndpoint(directory);
  if (!endpoint) throw unavailable();
  if (!HEX_64.test(ticket)) throw invalidTicket();

  const actionText = JSON.stringify(action);
  const decision =
    (await askOnce(endpoint, actionText, ticket, options)) ??
    (await askOnce(endpointAfterClose(directory, endpoint), actionText, ticket, options));

  switch (decision) {
    case "approve":
      return;
    case "ticket-rejected":
      throw new DesktopConsentError(
        "Relic Desktop did not accept this request. Start the action in the app again.",
        "ticket_rejected",
      );
    case "changed":
      throw new DesktopConsentError(
        "What was reviewed has changed. Review it again in the app.",
        "review_changed",
      );
    case "busy":
      throw new DesktopConsentError(
        "Relic Desktop is busy. Try again in a moment.",
        "approval_busy",
      );
    case null:
    case "unsupported":
      throw unsupported();
    default:
      throw unverified();
  }
}
