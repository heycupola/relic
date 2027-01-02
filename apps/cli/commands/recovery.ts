import {
  type AccountWithKeys,
  activateRecoveryCode,
  assertRemovableCode,
  loadRecoveryCopies,
  openWithRecoveryCode,
  prepareRecoveryCode,
  type RecoveryCopies,
  RecoveryError,
  removeRecoveryCode,
  requireKeys,
} from "@repo/auth";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { fingerprintPublicKey } from "../lib/access-request";
import { parseConvexError } from "../lib/cli";
import {
  assertDesktopAllowed,
  type ConsentAction,
  type DesktopFlags,
  guardedMode,
} from "../lib/desktop-consent";
import { printJson } from "../lib/json";
import {
  createCodeAtTerminal,
  defaultRecoveryDeps,
  failRecovery,
  formatDate,
  MAX_RECOVERY_INPUT_BYTES,
  promptRecoveryCode,
  RecoveryCancelledError,
  RecoveryCommandError,
  type RecoveryDeps,
  requireOwnSession,
  requirePerson,
  requirePresence,
  toActivationError,
  unlockForRecovery,
} from "../lib/recovery";
import ora from "../lib/spinner";
import * as ui from "../lib/ui";

export interface RecoveryStatusOptions {
  json?: boolean;
}

export interface RecoveryCheckOptions {
  stdin?: boolean;
  json?: boolean;
}

export interface RecoveryStatus {
  hasKeys: boolean;
  recoveryCode: { createdAt: number } | null;
  passkeys: number;
  canUnlock: boolean;
}

function withSpinner<T>(json: boolean | undefined, text: string, run: () => Promise<T>) {
  const spinner = json ? null : ora(text).start();
  return run().finally(() => spinner?.stop());
}

export function renderRecoveryStatus(status: RecoveryStatus, to: ui.Printer = ui.out): void {
  if (!status.hasKeys) {
    to.note("This account has no encryption keys yet. Run `relic password set` to create them.");
    return;
  }
  const { recoveryCode, passkeys, canUnlock } = status;
  to.kv([
    ["Recovery code", recoveryCode ? `made ${formatDate(recoveryCode.createdAt)}` : "none"],
    ["Passkeys", passkeys ? String(passkeys) : "none"],
    ["This device", canUnlock ? "can open your secrets" : "can't open your secrets"],
  ]);
  if (recoveryCode && canUnlock) return;
  to.blank();
  if (!recoveryCode) {
    to.hint(
      passkeys
        ? "Make a recovery code with `relic recovery create`, in case you lose your passkey too."
        : "If you forget your master password, only a recovery code can help. Make one with `relic recovery create`.",
    );
  }
  if (!canUnlock) to.hint("Run `relic unlock` to open your secrets on this device.");
}

export async function recoveryStatus(
  options: RecoveryStatusOptions,
  deps: RecoveryDeps,
): Promise<void> {
  const status = await withSpinner(options.json, "Loading...", async () => {
    await requireOwnSession(deps);
    const account = await deps.backend.getAccount();
    let withKeys: AccountWithKeys;
    try {
      withKeys = requireKeys(account);
    } catch {
      return { hasKeys: false, recoveryCode: null, passkeys: 0, canUnlock: false };
    }
    const [{ recoveryCode, passkeys }, privateKey] = await Promise.all([
      loadRecoveryCopies(deps.backend, withKeys.publicKey),
      deps.openWithDevice(withKeys),
    ]);
    return {
      hasKeys: true,
      recoveryCode: recoveryCode && { createdAt: recoveryCode.createdAt },
      passkeys,
      canUnlock: privateKey !== null,
    };
  });
  if (options.json) printJson(status);
  else renderRecoveryStatus(status);
}

interface Opened {
  mode: ReturnType<typeof guardedMode>;
  ticket: string;
}

/** The checks that need neither Relic nor the keychain, then the ticket. */
async function openGuard(options: DesktopFlags, what: string, deps: RecoveryDeps): Promise<Opened> {
  const mode = guardedMode(options, what);
  if (mode === "terminal") requirePerson(what, deps);
  if (mode !== "desktop") return { mode, ticket: "" };
  assertDesktopAllowed(deps.env as NodeJS.ProcessEnv);
  return { mode, ticket: await deps.readTicket() };
}

async function loadAccount(
  deps: RecoveryDeps,
): Promise<{ account: AccountWithKeys; copies: RecoveryCopies }> {
  await requireOwnSession(deps);
  const account = requireKeys(await deps.backend.getAccount());
  return { account, copies: await loadRecoveryCopies(deps.backend, account.publicKey) };
}

/** What `--review` prints and the app confirms. */
async function toCreateAction(
  account: AccountWithKeys,
  { recoveryCode }: RecoveryCopies,
): Promise<ConsentAction> {
  return {
    kind: "recovery.create",
    accountId: account.id,
    email: account.email ?? "",
    keyFingerprint: await fingerprintPublicKey(account.publicKey),
    replacesCreatedAt: recoveryCode?.createdAt ?? null,
  };
}

/** Makes a code, and only after a person agrees at a terminal or in the app. */
export async function recoveryCreate(options: DesktopFlags, deps: RecoveryDeps): Promise<void> {
  const { mode, ticket } = await openGuard(options, "Creating a recovery code", deps);
  if (mode === "desktop" && !deps.terminal.stdoutIsPipe) {
    throw new RecoveryCommandError(
      "--desktop writes the code only to a pipe or a socket.",
      "invalid_option",
    );
  }
  const { account, copies } = await withSpinner(options.json, "Loading...", () =>
    loadAccount(deps),
  );
  const older = copies.recoveryCode;
  const { privateKey, typed } = await unlockForRecovery(account, mode === "terminal", deps);

  if (mode === "terminal") {
    if (older) {
      const question = `Replace your recovery code of ${formatDate(older.createdAt)}? It stops working once the new one is confirmed.`;
      if (!(await deps.terminal.confirm(question, false))) {
        throw new RecoveryCancelledError("Cancelled. Your recovery code still works.");
      }
    }
    if (!typed) requirePresence(deps);
    await createCodeAtTerminal(privateKey, account.publicKey, older !== null, deps);
    return;
  }

  const action = await toCreateAction(account, copies);
  if (mode === "review") {
    printJson({ action });
    return;
  }
  await deps.requestConsent(action, ticket);
  const prepared = await prepareRecoveryCode(privateKey, account.publicKey);
  let replaced: boolean | null;
  try {
    ({ replaced } = await activateRecoveryCode(deps.backend, prepared));
  } catch (err) {
    throw toActivationError(err, "Make another one when you are connected again.");
  }
  printJson({ status: "created", code: prepared.code, replaced: replaced ?? older !== null });
}

/** The code as it was piped in, as `{"recoveryCode":"..."}` or one line. */
export function parseRecoveryCheckInput(text: string): string {
  let code: unknown = text.trim();
  if (text.trimStart().startsWith("{")) {
    try {
      code = (JSON.parse(text) as { recoveryCode?: unknown }).recoveryCode;
    } catch {
      // The parser can quote its input in its message, so that error must not get out.
      code = undefined;
    }
    if (typeof code !== "string") {
      throw new RecoveryCommandError(
        'Stdin must be {"recoveryCode":"..."} or one line with the code.',
        "invalid_option",
      );
    }
  }
  if (!code) throw new RecoveryCommandError("No recovery code on stdin.", "invalid_option");
  return code as string;
}

export async function recoveryCheck(
  options: RecoveryCheckOptions,
  deps: RecoveryDeps,
): Promise<void> {
  const { terminal, backend } = deps;
  if (terminal.stdinIsTTY && (options.stdin || options.json)) {
    throw new RecoveryCommandError(
      options.stdin
        ? "--stdin expects the recovery code piped on stdin."
        : "--json needs --stdin or piped input; hidden prompts cannot be used with JSON output.",
      "invalid_option",
    );
  }
  await requireOwnSession(deps);
  let code: string | null;
  if (terminal.stdinIsTTY) {
    // Nobody should type a long code only to read that there is none.
    const { copies } = await withSpinner(options.json, "Loading...", () => loadAccount(deps));
    if (!copies.recoveryCode) {
      throw new RecoveryError("This account has no recovery code.", "no_recovery_code");
    }
    code = await promptRecoveryCode(terminal);
    if (code === null) throw new RecoveryCancelledError("Cancelled. Nothing was checked.");
  } else {
    code = parseRecoveryCheckInput(await terminal.readStdin(MAX_RECOVERY_INPUT_BYTES));
  }
  const typed = code;
  await withSpinner(options.json, "Checking...", () => openWithRecoveryCode(backend, typed));
  if (options.json) printJson({ status: "valid" });
  else ui.out.ok("This recovery code works");
}

function remainingWays(passkeys: number): string {
  const others = passkeys ? ` and ${ui.plural(passkeys, "passkey")}` : "";
  return `After this, only your master password${others} can open your secrets. If you lose ${passkeys ? "them" : "it"} too, nobody can recover them.`;
}

/** Removes the code, and only after a person agrees at a terminal or in the app. */
export async function recoveryRemove(options: DesktopFlags, deps: RecoveryDeps): Promise<void> {
  const { mode, ticket } = await openGuard(options, "Removing the recovery code", deps);
  const { account, copies } = await withSpinner(options.json, "Loading...", () =>
    loadAccount(deps),
  );
  const { recoveryCode, passkeys } = copies;
  if (!recoveryCode) {
    throw new RecoveryError("This account has no recovery code.", "no_recovery_code");
  }
  assertRemovableCode(account, copies);
  if (mode === "terminal") {
    ui.out.warn(remainingWays(passkeys));
    const question = `Remove your recovery code of ${formatDate(recoveryCode.createdAt)}?`;
    if (!(await deps.terminal.confirm(question, false))) {
      throw new RecoveryCancelledError("Cancelled. Your recovery code still works.");
    }
  } else {
    const action: ConsentAction = {
      kind: "recovery.remove",
      accountId: account.id,
      email: account.email ?? "",
      createdAt: recoveryCode.createdAt,
      passkeys,
    };
    if (mode === "review") {
      printJson({ action });
      return;
    }
    await deps.requestConsent(action, ticket);
  }

  try {
    await removeRecoveryCode(deps.backend, recoveryCode);
  } catch (err) {
    if (parseConvexError(err).code !== "INVALID_ARGUMENTS") throw err;
    throw new RecoveryCommandError(
      "This recovery code was already replaced or removed. Run `relic recovery status` to see what there is now.",
      "no_recovery_code",
    );
  }
  if (options.json) printJson({ status: "removed" });
  else ui.out.ok("Recovery code removed");
}

/** Runs one action, and reports what goes wrong without repeating any input. */
export async function runRecoveryAction(
  action: string,
  json: boolean | undefined,
  run: (deps: RecoveryDeps) => Promise<void>,
  deps: RecoveryDeps = defaultRecoveryDeps,
): Promise<void> {
  try {
    await run(deps);
    trackEvent("cli_command_executed", { command: "recovery", action, json: !!json });
  } catch (err) {
    await failRecovery(err, json, deps);
  }
}

export interface RecoveryHandlers {
  status(options: RecoveryStatusOptions): Promise<void>;
  create(options: DesktopFlags): Promise<void>;
  check(options: RecoveryCheckOptions): Promise<void>;
  remove(options: DesktopFlags): Promise<void>;
}

const defaultHandlers: RecoveryHandlers = {
  status: (options) =>
    runRecoveryAction("status", options.json, (deps) => recoveryStatus(options, deps)),
  create: (options) =>
    runRecoveryAction("create", options.json, (deps) => recoveryCreate(options, deps)),
  check: (options) =>
    runRecoveryAction("check", options.json, (deps) => recoveryCheck(options, deps)),
  remove: (options) =>
    runRecoveryAction("remove", options.json, (deps) => recoveryRemove(options, deps)),
};

const RECOVERY_HELP = `
A recovery code opens your secrets when you have forgotten your master password.
It is made on this device and shown once. An account has one: a new code replaces
the old one after you have typed two of its groups back. Rotating your encryption
keys removes it.

create and remove need a person at a terminal. A code is never accepted as an
argument: check asks for it, or reads {"recoveryCode":"..."} or one line from stdin.

Examples:
  $ relic recovery create
  $ relic recovery check
  $ relic recovery check --stdin --json < code.json
  $ relic password reset --recovery-code`;

function withDesktopOptions(command: Command): Command {
  return command
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Print the result as JSON");
}

export function registerRecoveryCommands(
  program: Command,
  handlers: RecoveryHandlers = defaultHandlers,
): void {
  const recovery = program
    .command("recovery")
    .description("Manage the recovery code for a forgotten master password")
    .addHelpText("after", RECOVERY_HELP);

  recovery
    .command("status")
    .description("Show what can open your secrets besides the master password")
    .option("--json", "Output machine-readable JSON")
    .action((options: RecoveryStatusOptions) => handlers.status(options));

  withDesktopOptions(
    recovery
      .command("create")
      .description("Make a recovery code and show it once, in place of an older one"),
  ).action((options: DesktopFlags) => handlers.create(options));

  recovery
    .command("check")
    .description("Check that a recovery code works, without using it up")
    .option("--stdin", "Read the recovery code from stdin as JSON or one line")
    .option("--json", "Output machine-readable JSON")
    .action((options: RecoveryCheckOptions) => handlers.check(options));

  withDesktopOptions(
    recovery.command("remove").description("Remove the recovery code, so it stops working"),
  ).action((options: DesktopFlags) => handlers.remove(options));
}
