import { isatty } from "node:tty";
import * as p from "@clack/prompts";
import {
  type AccountWithKeys,
  isKeychainAvailable,
  isPasswordFromEnv,
  openWithRecoveryCode,
  openWithThisDevice,
  RecoveryError,
  rememberPrivateKey,
  requestDeviceUnlock,
  requireKeys,
  SITE_URL,
  waitForDeviceUnlock,
} from "@repo/auth";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import { NO_KEYS_MESSAGE } from "../lib/cli";
import { isCi } from "../lib/desktop-consent";
import { type Failure, toFailure } from "../lib/failure";
import { pickJsonErrorDetails } from "../lib/json";
import {
  defaultRecoveryDeps,
  MAX_RECOVERY_INPUT_BYTES,
  readBoundedStdin,
  requireOwnSession,
} from "../lib/recovery";
import ora from "../lib/spinner";
import { stdinChunks } from "../lib/stdin";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import {
  createUnlockBackend,
  deviceName,
  isTemporaryFailure,
  type UnlockBackend,
  UnlockCancelledError,
  UnlockCommandError,
} from "../lib/unlock";
import { defaultPasswordDeps, passwordUnlock } from "./password";
import { parseRecoveryCheckInput } from "./recovery";

const MAX_ATTEMPTS = 3;
const INTERRUPTED_EXIT_CODE = 130;

const NO_KEYCHAIN_MESSAGE =
  "This device has no keychain that Relic can use, so it would be unlocked for this process only. Relic asks for the master password in a terminal when a command needs it. If you lost the password, set a new one with `relic password reset --recovery-code`. In CI, use a service account.";
const KEYCHAIN_REFUSED_MESSAGE =
  "The keychain of this device refused the key, so the device is locked again. Unlock the keychain and run `relic unlock` again.";
const WRONG_ENV_PASSWORD_MESSAGE =
  "RELIC_PASSWORD does not open this account, and it comes before everything that is saved on this device. Correct or unset it.";

export type UnlockWay = "device" | "password" | "recovery_code";

export interface UnlockOptions {
  device?: boolean;
  recoveryCode?: boolean;
  stdin?: boolean;
  /** False with `--no-open`. */
  open?: boolean;
  json?: boolean;
}

export interface UnlockDeps {
  backend(): UnlockBackend;
  requireSession(): Promise<void>;
  /** The private key from what is saved here, or null. Never asks. */
  openWithThisDevice(account: AccountWithKeys): Promise<CryptoKey | null>;
  isPasswordFromEnv(): boolean;
  isKeychainAvailable(): Promise<boolean>;
  /** False when the keychain did not take the key. */
  remember(account: AccountWithKeys, privateKey: CryptoKey): Promise<boolean>;
  /** Asks for the master password and saves it, with messages of its own. False when it failed. */
  unlockWithPassword(): Promise<boolean>;
  isInteractive(): boolean;
  /** Null when the person cancelled. `later` offers to leave the device locked. */
  chooseWay(ways: UnlockWay[], later: boolean): Promise<UnlockWay | null>;
  askRecoveryCode(): Promise<string | null>;
  readStdin(): Promise<string>;
  openUrl(url: string): Promise<void>;
  /** Calls `stop` on Ctrl-C or when the process is asked to end. Returns how to undo that. */
  onInterrupt(stop: () => void): () => void;
  /** Between two questions to the server. For tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  exit(code: number): Promise<never>;
}

const WAY_LABELS: Record<UnlockWay, { label: string; hint?: string }> = {
  device: { label: "Another device or browser", hint: "one that can open your secrets" },
  password: { label: "Master password" },
  recovery_code: { label: "Recovery code" },
};

async function chooseWay(ways: UnlockWay[], later: boolean): Promise<UnlockWay | null> {
  const choice = await p.select<UnlockWay | "later">({
    message: "Unlock this device with",
    output: process.stderr,
    options: [
      ...ways.map((value) => ({ value, ...WAY_LABELS[value] })),
      ...(later ? [{ value: "later" as const, label: "Not now" }] : []),
    ],
  });
  return p.isCancel(choice) || choice === "later" ? null : choice;
}

async function askRecoveryCode(): Promise<string | null> {
  const code = await p.password({
    message: "Recovery code",
    output: process.stderr,
    validate: (value) => (value ? undefined : "Required"),
  });
  return p.isCancel(code) ? null : code;
}

/** Ctrl-C during the wait. At a prompt it only cancels the prompt. */
class InterruptedError extends UnlockCancelledError {}

class StoppedError extends Error {}

/** Uses the command that already does this, but an exit of it only ends the attempt. */
async function unlockWithPassword(): Promise<boolean> {
  try {
    await passwordUnlock(
      {},
      {
        ...defaultPasswordDeps,
        exit: async () => {
          throw new StoppedError();
        },
      },
    );
    return true;
  } catch (err) {
    if (err instanceof StoppedError) return false;
    throw err;
  }
}

export const defaultUnlockDeps: UnlockDeps = {
  backend: createUnlockBackend,
  requireSession: () => requireOwnSession(defaultRecoveryDeps),
  openWithThisDevice: (account) => openWithThisDevice(account),
  isPasswordFromEnv,
  isKeychainAvailable,
  remember: (account, privateKey) => rememberPrivateKey(account, privateKey),
  unlockWithPassword,
  // Not `process.stdin.isTTY`: a look at that stream can lose piped input, see `stdinChunks`.
  isInteractive: () => isatty(0) && isatty(2) && !isCi(),
  chooseWay,
  askRecoveryCode,
  readStdin: () => readBoundedStdin(stdinChunks(), MAX_RECOVERY_INPUT_BYTES),
  async openUrl(url) {
    const { default: open } = await import("open");
    await open(url);
  },
  onInterrupt(stop) {
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    };
  },
  exit: exitWithTelemetry,
};

/** One document per line, because `--device` prints two of them while it runs. */
function printJsonLine(value: unknown): void {
  console.log(JSON.stringify(value));
}

export function unlockDeviceUrl(code: string): string {
  // Browsers don't send what is after the #, so the code doesn't reach the server.
  return `${SITE_URL}/dashboard/unlock-device#${code}`;
}

async function remember(
  account: AccountWithKeys,
  privateKey: CryptoKey,
  deps: UnlockDeps,
): Promise<void> {
  if (await deps.remember(account, privateKey)) return;
  throw new UnlockCommandError(
    (await deps.isKeychainAvailable()) ? KEYCHAIN_REFUSED_MESSAGE : NO_KEYCHAIN_MESSAGE,
    "password_not_saved",
  );
}

async function unlockWithDevice(options: UnlockOptions, deps: UnlockDeps): Promise<void> {
  const backend = deps.backend();
  const interrupted = new AbortController();
  // Before the request, so that one that was just made is still deleted.
  const stopListening = deps.onInterrupt(() => interrupted.abort(new InterruptedError()));
  const spinner = options.json ? null : ora("Asking your other devices...").start();
  try {
    const request = await requestDeviceUnlock(backend, deviceName());
    const url = unlockDeviceUrl(request.code);
    if (options.json) {
      printJsonLine({
        status: "waiting",
        code: request.code,
        url,
        expiresAt: request.expiresAt,
      });
    } else {
      spinner?.stop();
      ui.out.kv([
        ["Code", pc.bold(request.code)],
        ["URL", url],
      ]);
      ui.out.hint(
        "Enter the code where you can open your secrets: on that page, or with `relic device approve` on another device.",
      );
      spinner?.start("Waiting for approval...");
    }
    if (options.open !== false) {
      // The person can open the page by hand, so a device without a browser is no failure.
      deps.openUrl(url).catch(() => {});
    }
    const privateKey = await waitForDeviceUnlock(backend, request, {
      signal: interrupted.signal,
      isTemporary: isTemporaryFailure,
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
    if (spinner) spinner.text = "Saving the key on this device...";
    await remember(request.account, privateKey, deps);
  } finally {
    spinner?.stop();
    stopListening();
  }
}

async function unlockWithRecoveryCode(options: UnlockOptions, deps: UnlockDeps): Promise<void> {
  const open = async (code: string) => {
    const spinner = options.json ? null : ora("Checking the recovery code...").start();
    try {
      const { account, privateKey } = await openWithRecoveryCode(deps.backend(), code);
      await remember(account, privateKey, deps);
    } finally {
      spinner?.stop();
    }
  };
  if (options.stdin) return open(parseRecoveryCheckInput(await deps.readStdin()));

  for (let attempt = 1; ; attempt++) {
    const code = await deps.askRecoveryCode();
    if (code === null) throw new UnlockCancelledError();
    try {
      return await open(code);
    } catch (err) {
      const canRetry =
        err instanceof RecoveryError &&
        (err.code === "recovery_code_invalid" || err.code === "recovery_code_wrong");
      if (!canRetry || attempt === MAX_ATTEMPTS) throw err;
      ui.err.warn(err.message);
    }
  }
}

function validateOptions(options: UnlockOptions, deps: UnlockDeps): void {
  const invalid = (message: string) => new UnlockCommandError(message, "invalid_option");
  if (options.device && options.recoveryCode) {
    throw invalid("--device and --recovery-code can't be used together.");
  }
  if (options.stdin && !options.recoveryCode) throw invalid("--stdin needs --recovery-code.");
  if (options.open === false && !options.device) throw invalid("--no-open needs --device.");
  if (options.device || options.stdin) return;
  if (options.json || !deps.isInteractive()) {
    throw invalid(
      options.recoveryCode
        ? `${options.json ? "--json" : "A shell without a person"} needs --stdin with the recovery code.`
        : "Without a terminal, use --device or --recovery-code --stdin. To save the master password, use `relic password unlock --stdin`.",
    );
  }
}

/** False when the person left the device locked, or an attempt failed that said so itself. */
async function unlockLockedDevice(
  account: AccountWithKeys,
  options: UnlockOptions,
  deps: UnlockDeps,
  later: boolean,
): Promise<boolean> {
  let way: UnlockWay | null = options.device
    ? "device"
    : options.recoveryCode
      ? "recovery_code"
      : null;
  if (!way) {
    // A choice that can't work is not offered. When the list is out of reach, nobody knows.
    const hasCode = await deps
      .backend()
      .listCopies()
      .then(
        (copies) =>
          copies.some((c) => c.kind === "recovery_code" && c.publicKey === account.publicKey),
        () => true,
      );
    way = await deps.chooseWay(
      ["device", "password", ...(hasCode ? (["recovery_code"] as const) : [])],
      later,
    );
    if (!way) {
      if (later) return false;
      throw new UnlockCancelledError();
    }
  }
  if (way === "password") return deps.unlockWithPassword();
  await (way === "device"
    ? unlockWithDevice(options, deps)
    : unlockWithRecoveryCode(options, deps));
  trackEvent("cli_command_executed", { command: "unlock", action: way, json: !!options.json });
  if (options.json) printJsonLine({ status: "unlocked" });
  else ui.err.ok("This device is unlocked");
  return true;
}

function toUnlockFailure(err: unknown): Failure {
  if (err instanceof RecoveryError && err.code === "no_keys") {
    return { code: "no_keys", message: NO_KEYS_MESSAGE };
  }
  return toFailure(err);
}

function printFailure(err: unknown, json = false): void {
  const failure = toUnlockFailure(err);
  if (json) {
    const { code, message } = failure;
    printJsonLine({ error: { code, message, ...pickJsonErrorDetails(failure) } });
  } else if (err instanceof UnlockCancelledError) ui.err.note(failure.message);
  else ui.err.fail(failure.message);
}

export async function unlock(
  options: UnlockOptions,
  deps: UnlockDeps = defaultUnlockDeps,
): Promise<void> {
  let exitCode = 0;
  try {
    validateOptions(options, deps);
    await deps.requireSession();
    const account = requireKeys(await deps.backend().getAccount());
    if (await deps.openWithThisDevice(account)) {
      if (options.json) printJsonLine({ status: "unlocked" });
      else ui.err.ok("This device is already unlocked");
      return;
    }
    if (deps.isPasswordFromEnv()) {
      throw new UnlockCommandError(WRONG_ENV_PASSWORD_MESSAGE, "password_incorrect");
    }
    // Asked first, so that no key travels to a device that can't keep it.
    if (!(await deps.isKeychainAvailable())) {
      throw new UnlockCommandError(NO_KEYCHAIN_MESSAGE, "password_not_saved");
    }
    if (!(await unlockLockedDevice(account, options, deps, false))) exitCode = 1;
  } catch (err) {
    printFailure(err, options.json);
    exitCode = err instanceof InterruptedError ? INTERRUPTED_EXIT_CODE : 1;
  }
  if (exitCode !== 0) await deps.exit(exitCode);
}

/**
 * Right after a login: offers to unlock a device that can't open the account yet. The login
 * worked, so nothing here makes it fail.
 */
export async function offerUnlock(deps: UnlockDeps = defaultUnlockDeps): Promise<void> {
  if (!deps.isInteractive() || deps.isPasswordFromEnv()) return;
  try {
    const user = await deps.backend().getAccount();
    if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) return;
    const account = requireKeys(user);
    // Without a keychain, each command asks for the password itself.
    if (!(await deps.isKeychainAvailable()) || (await deps.openWithThisDevice(account))) return;
    if (!(await unlockLockedDevice(account, {}, deps, true))) {
      ui.err.hint("Unlock this device later with `relic unlock`.");
    }
  } catch (err) {
    printFailure(err);
    ui.err.hint("Try again with `relic unlock`.");
  }
}

const UNLOCK_HELP = `
A device is unlocked when it has your private key or your master password in its
keychain. Commands that read or write secrets need that.

--device makes a request and shows a code. Enter the code in a browser or on a
device that is unlocked already. The key is encrypted for this device on the way.

A recovery code is never accepted as a command argument. --recovery-code asks for
it, or reads one line or {"recoveryCode":"..."} with --stdin.

--json needs --device, which prints one JSON document per line, or --recovery-code
with --stdin.

Examples:
  $ relic unlock
  $ relic unlock --device --no-open
  $ relic unlock --recovery-code --stdin --json < recovery-code.txt`;

export function registerUnlockCommand(program: Command, run: typeof unlock = unlock): void {
  program
    .command("unlock")
    .description("Unlock this device with another device, your master password or a recovery code")
    .option("--device", "Get the key from another device or a browser")
    .option("--no-open", "Do not open the browser (needs --device)")
    .option("--recovery-code", "Use your recovery code")
    .option("--stdin", "Read the recovery code from stdin (needs --recovery-code)")
    .option("--json", "Output machine-readable JSON")
    .addHelpText("after", UNLOCK_HELP)
    .action((options: UnlockOptions) => run(options));
}
