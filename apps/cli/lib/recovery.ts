/** What `relic recovery` and `relic password reset` share at the terminal and against Relic. */
import { fstatSync } from "node:fs";
import * as p from "@clack/prompts";
import {
  type AccountWithKeys,
  activateRecoveryCode,
  matchesRecoveryCodeGroup,
  openWithThisDevice,
  parseRecoveryCode,
  pickGroupsToConfirm,
  prepareRecoveryCode,
  type RecoveryBackend,
  RecoveryCodeUnconfirmedError,
  confirmPresence,
  NOT_CONFIRMED_MESSAGE,
  type Presence,
  RecoveryError,
  unlockPrivateKey,
} from "@repo/auth";
import { api, type Id } from "@repo/backend";
import { CryptoError } from "@repo/crypto";
import pc from "picocolors";
import { getApi } from "./api";
import { hasActiveSession, NO_KEYS_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "./cli";
import { isCi, needsTerminalMessage, readTicket, requestDesktopConsent } from "./desktop-consent";
import { type Failure, toFailure } from "./failure";
import { type JsonErrorCode, printJsonError } from "./json";
import ora from "./spinner";
import { stdinChunks } from "./stdin";
import { exitWithTelemetry } from "./telemetry";
import * as ui from "./ui";

export const MAX_RECOVERY_INPUT_BYTES = 16 * 1024;
const MAX_TYPING_MISTAKES = 3;

export class RecoveryCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "RecoveryCommandError";
  }
}

/** The person stopped at a prompt. The message says what that means for the account. */
export class RecoveryCancelledError extends RecoveryCommandError {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryCancelledError";
  }
}

export interface RecoveryTerminal {
  /** Input and both outputs are terminals, so a person reads and answers. */
  readonly interactive: boolean;
  readonly stdinIsTTY: boolean;
  /** stdout goes to another process, not to a terminal or a file. */
  readonly stdoutIsPipe: boolean;
  readStdin(maxBytes: number): Promise<string>;
  /** Every prompt gives null when the person cancels. */
  confirm(message: string, initialValue: boolean): Promise<boolean | null>;
  text(message: string, problem: (value: string) => string | undefined): Promise<string | null>;
  secret(message: string): Promise<string | null>;
}

export interface RecoveryDeps {
  hasSession(): Promise<boolean>;
  backend: RecoveryBackend;
  /** Opens the keys with what this device has saved. Never asks. */
  openWithDevice(account: AccountWithKeys): Promise<CryptoKey | null>;
  /** The same, but asks for the master password on a device without a keychain. */
  unlock(account: AccountWithKeys): Promise<CryptoKey | null>;
  /** Has the system ask for the login password, where it can. */
  confirmPresence(): Presence;
  terminal: RecoveryTerminal;
  readTicket(): Promise<string>;
  requestConsent: typeof requestDesktopConsent;
  env: Record<string, string | undefined>;
  exit(code: number): Promise<never>;
}

export const recoveryBackend: RecoveryBackend = {
  getAccount: () => getApi().getFullUser(),
  listCopies: () => getApi().withClient((client) => client.query(api.unlockMethod.list, {})),
  saveRecoveryCode: ({ publicKey, salt, wrappedPrivateKey }) =>
    getApi().withClient((client) =>
      client.mutation(api.unlockMethod.saveRecoveryCode, { publicKey, salt, wrappedPrivateKey }),
    ),
  removeCopy: (id) =>
    getApi().withClient((client) =>
      client.mutation(api.unlockMethod.remove, { id: id as Id<"unlockMethod"> }),
    ),
  updatePassword: (args) =>
    getApi().withClient((client) => client.mutation(api.userKey.updatePassword, args)),
};

export async function readBoundedStdin(
  stream: AsyncIterable<Uint8Array | string>,
  maxBytes: number,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    total += bytes.byteLength;
    if (total > maxBytes) {
      throw new RecoveryCommandError(`Input exceeds ${maxBytes} bytes.`, "invalid_option");
    }
    chunks.push(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new RecoveryCommandError("Input is not valid UTF-8.", "invalid_option");
  }
}

function createTerminal(): RecoveryTerminal {
  const output = process.stderr;
  const answer = <T>(value: T): Exclude<T, symbol> | null =>
    p.isCancel(value) ? null : (value as Exclude<T, symbol>);
  return {
    get interactive() {
      return !!process.stdin.isTTY && !!process.stdout.isTTY && !!process.stderr.isTTY;
    },
    get stdinIsTTY() {
      return !!process.stdin.isTTY;
    },
    get stdoutIsPipe() {
      try {
        const stdout = fstatSync(1);
        return stdout.isFIFO() || stdout.isSocket();
      } catch {
        return false;
      }
    },
    readStdin: (maxBytes) => readBoundedStdin(stdinChunks(), maxBytes),
    confirm: async (message, initialValue) =>
      answer(await p.confirm({ message, initialValue, output })),
    text: async (message, problem) =>
      answer(await p.text({ message, output, validate: (value) => problem(value ?? "") })),
    secret: async (message) =>
      answer(
        await p.password({
          message,
          output,
          validate: (value) => (value ? undefined : "Required"),
        }),
      ),
  };
}

export const defaultRecoveryDeps: RecoveryDeps = {
  hasSession: hasActiveSession,
  backend: recoveryBackend,
  openWithDevice: (account) => openWithThisDevice(account),
  unlock: (account) => unlockPrivateKey(account),
  confirmPresence: () => confirmPresence(),
  terminal: createTerminal(),
  readTicket: () => readTicket(),
  requestConsent: requestDesktopConsent,
  env: process.env,
  exit: exitWithTelemetry,
};

/** Recovery belongs to a person's own account, never to a token. */
export async function requireOwnSession(
  deps: Pick<RecoveryDeps, "env" | "hasSession">,
): Promise<void> {
  if (deps.env.RELIC_SERVICE_TOKEN || deps.env.RELIC_API_KEY) {
    throw new RecoveryCommandError(
      "Unset RELIC_SERVICE_TOKEN and RELIC_API_KEY to manage your own account.",
      "invalid_option",
    );
  }
  if (!(await deps.hasSession())) {
    throw new RecoveryCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

/** Refuses a shell without a person. `what` starts the sentence, for example "Removing a code". */
export function requirePerson(what: string, deps: Pick<RecoveryDeps, "env" | "terminal">): void {
  if (!deps.terminal.interactive || isCi(deps.env as NodeJS.ProcessEnv)) {
    throw new RecoveryCommandError(needsTerminalMessage(what), "invalid_option");
  }
}

/**
 * Stops a program that only imitates a terminal. For a key that this device opened by itself: a
 * master password that was typed just now is proof enough.
 */
export function requirePresence(deps: Pick<RecoveryDeps, "confirmPresence">): void {
  if (deps.confirmPresence() === "refused") {
    throw new RecoveryCommandError(NOT_CONFIRMED_MESSAGE, "approval_required");
  }
}

/**
 * The private key for a new code: from this device, or with the password typed at the prompt.
 * `typed` says which.
 */
export async function unlockForRecovery(
  account: AccountWithKeys,
  mayAsk: boolean,
  deps: Pick<RecoveryDeps, "openWithDevice" | "unlock">,
): Promise<{ privateKey: CryptoKey; typed: boolean }> {
  let privateKey = await deps.openWithDevice(account);
  const typed = !privateKey;
  if (!privateKey && mayAsk) {
    try {
      privateKey = await deps.unlock(account);
    } catch (err) {
      if (!(err instanceof CryptoError) || err.code !== "DECRYPTION_FAILED") throw err;
      throw new RecoveryCommandError(
        "This master password doesn't open your encryption keys. Run `relic unlock`, or `relic password reset` if you forgot it.",
        "password_incorrect",
      );
    }
  }
  if (privateKey) return { privateKey, typed };
  throw new RecoveryCommandError(
    "This device can't open your encryption keys. Run `relic unlock` first.",
    "password_required",
  );
}

export function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * The code on one line, so that it can be copied, with the number of each group under it. It works
 * only after the confirmation, and the text says so before anybody can walk away with it.
 */
export function renderRecoveryCode(code: string, to: ui.Printer = ui.out): void {
  const numbers = code
    .split("-")
    .map((group, index) => String(index + 1).padEnd(group.length))
    .join(" ")
    .trimEnd();
  to.blank();
  to.title("Your recovery code");
  to.blank();
  to.line(`  ${pc.bold(code)}`);
  to.line(`  ${pc.dim(numbers)}`);
  to.blank();
  to.hint(
    "Keep it in a password manager or on paper, not only on this computer. Anyone who has it can open your secrets.",
  );
  to.hint("It works once you have typed two of its groups below, and it isn't shown again.");
  to.blank();
}

const UNCONFIRMED_MESSAGE =
  "Relic couldn't be reached, so the new recovery code may or may not work.";

/** An activation that nobody could confirm. `advice` is the next step. */
export function toActivationError(err: unknown, advice: string): unknown {
  // Without a cause: a message further down the chain would take the place of this one.
  return err instanceof RecoveryCodeUnconfirmedError
    ? new RecoveryCommandError(`${UNCONFIRMED_MESSAGE} ${advice}`, "network")
    : err;
}

/**
 * Makes a code, shows it and has the person prove that it is saved. Only then does it take the
 * place of the older one: a closed terminal must not leave the account without a working code.
 */
export async function createCodeAtTerminal(
  privateKey: CryptoKey,
  publicKey: string,
  hasOlderCode: boolean,
  deps: Pick<RecoveryDeps, "backend" | "terminal">,
  to: ui.Printer = ui.out,
): Promise<void> {
  const prepared = await prepareRecoveryCode(privateKey, publicKey);
  const { code } = prepared;
  renderRecoveryCode(code, to);

  const older = hasOlderCode ? " Your earlier code still works." : "";
  for (const index of pickGroupsToConfirm(code)) {
    const typed = await deps.terminal.text(`Type group ${index + 1} of the code`, (value) =>
      matchesRecoveryCodeGroup(value, code, index)
        ? undefined
        : `That isn't group ${index + 1}. Look at the code again.`,
    );
    if (typed === null) {
      throw new RecoveryCancelledError(`Cancelled. The code above doesn't work.${older}`);
    }
  }

  const spinner = ora("Saving...").start();
  let replaced: boolean;
  try {
    replaced = (await activateRecoveryCode(deps.backend, prepared)).replaced ?? hasOlderCode;
  } catch (err) {
    spinner.stop();
    if (err instanceof RecoveryCodeUnconfirmedError) {
      throw toActivationError(
        err,
        `Keep it${hasOlderCode ? " and your earlier one" : ""}, and try it with \`relic recovery check\` later.`,
      );
    }
    const { code: reason, message } = toRecoveryFailure(err);
    throw new RecoveryCommandError(
      `The code above doesn't work, and nothing else changed. ${message}`,
      reason,
    );
  }
  spinner.stop();
  to.ok(
    replaced
      ? "The new recovery code works. The earlier one doesn't anymore."
      : "The recovery code works",
  );
  to.detail("If you forget your master password, run `relic password reset`.");
}

/** Asks for a code, again after a typing mistake. Null when the person cancels. */
export async function promptRecoveryCode(
  terminal: Pick<RecoveryTerminal, "secret">,
  to: ui.Printer = ui.err,
): Promise<string | null> {
  for (let mistakes = 1; ; mistakes++) {
    const typed = await terminal.secret("Recovery code");
    if (typed === null) return null;
    try {
      return await parseRecoveryCode(typed);
    } catch (err) {
      if (!(err instanceof RecoveryError) || mistakes >= MAX_TYPING_MISTAKES) throw err;
      to.warn(err.message);
    }
  }
}

/** Any error of these commands as a code and a message. */
export function toRecoveryFailure(err: unknown): Failure {
  if (err instanceof RecoveryCommandError) return { code: err.code, message: err.message };
  if (err instanceof RecoveryError) {
    switch (err.code) {
      case "no_keys":
        return { code: "no_keys", message: NO_KEYS_MESSAGE };
      case "weak_password":
        return { code: "invalid_option", message: err.message };
      case "code_is_password":
      case "account_changed":
      case "damaged":
        return { code: "failed", message: err.message };
      case "no_recovery_code":
        return {
          code: err.code,
          message: `${err.message} Make one with \`relic recovery create\`.`,
        };
      default:
        return { code: err.code, message: err.message };
    }
  }
  return toFailure(err);
}

/** Reports a failure where the output of the command goes, and exits. */
export async function failRecovery(
  err: unknown,
  json: boolean | undefined,
  deps: Pick<RecoveryDeps, "exit">,
): Promise<void> {
  const failure = toRecoveryFailure(err);
  if (json) printJsonError(failure);
  else ui.err[failure.message.startsWith("Cancelled") ? "note" : "fail"](failure.message);
  await deps.exit(1);
}
