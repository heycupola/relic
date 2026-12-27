import * as p from "@clack/prompts";
import {
  cacheUserKeys,
  clearPassword,
  getUserKeyCacheDb,
  isKeychainAvailable,
  savePassword,
  validatePassword,
  type CachedUserKeys,
  type PasswordAccount,
} from "@repo/auth";
import { api } from "@repo/backend";
import {
  createUserKeys,
  CryptoError,
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  generateSalt,
  type SerializedKeyPair,
} from "@repo/crypto";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { getApi, type FullUser } from "../lib/api";
import {
  hasActiveSession,
  isAuthError,
  NO_KEYS_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
} from "../lib/cli";
import { type Failure, toFailure, toJsonFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { stdinChunks } from "../lib/stdin";
import { exitWithTelemetry } from "../lib/telemetry";

const MAX_PASSWORD_INPUT_BYTES = 16 * 1024;
const NO_KEYCHAIN_MESSAGE =
  "This device has no keychain that Relic can use, so the master password isn't saved. Relic asks for it in a terminal when a command needs it.";
const KEYCHAIN_REFUSED_MESSAGE =
  "The keychain of this device refused the master password, so it isn't saved. Unlock the keychain and run `relic password unlock` again.";
const KEYS_EXIST_MESSAGE =
  "This account already has encryption keys. Run `relic password unlock` to save its master password on this device.";

export interface PasswordChangeInput {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordChangeOptions {
  stdin?: boolean;
  json?: boolean;
}

export interface PasswordUnlockOptions {
  stdin?: boolean;
  json?: boolean;
}

export interface PasswordSetOptions {
  stdin?: boolean;
  json?: boolean;
}

export interface PasswordCommandDeps {
  hasSession(): Promise<boolean>;
  getFullUser(): Promise<FullUser>;
  storeUserKeys(keys: SerializedKeyPair): Promise<void>;
  updatePassword(args: { encryptedPrivateKey: string; salt: string }): Promise<void>;
  /** False when the keychain did not take it. */
  savePassword(password: string, account?: PasswordAccount): Promise<boolean | void>;
  isKeychainAvailable(): Promise<boolean>;
  clearPassword(): Promise<void>;
  cacheUserKeys(keys: CachedUserKeys): Promise<void>;
  promptInput(): Promise<PasswordChangeInput>;
  promptPassword(): Promise<string>;
  promptFirstPassword(): Promise<string>;
  stdinIsTTY(): boolean;
  readStdin(maxBytes: number): Promise<string>;
  now(): number;
  exit(code: number): Promise<never>;
}

export class PasswordCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "PasswordCommandError";
  }
}

function unwrapPrompt<T>(
  value: T,
  cancelled = "Cancelled. Your password was not changed.",
): Exclude<T, symbol> {
  if (p.isCancel(value)) throw new PasswordCommandError(cancelled, "failed");
  return value as Exclude<T, symbol>;
}

/** Asks for a password that does not exist yet, twice. */
async function promptTwice(
  message: string,
  confirmMessage: string,
  cancelled?: string,
): Promise<string> {
  const output = process.stderr;
  const password = unwrapPrompt(
    await p.password({
      message,
      output,
      validate: (value) => {
        if (!value) return "Required";
        const validation = validatePassword(value);
        return validation.isValid ? undefined : validation.errors.join(", ");
      },
    }),
    cancelled,
  );
  unwrapPrompt(
    await p.password({
      message: confirmMessage,
      output,
      validate: (value) => (value === password ? undefined : "Passwords do not match"),
    }),
    cancelled,
  );
  return password;
}

async function defaultPromptInput(): Promise<PasswordChangeInput> {
  const required = (value: string | undefined) => (value ? undefined : "Required");
  const currentPassword = unwrapPrompt(
    await p.password({ message: "Current password", output: process.stderr, validate: required }),
  );
  const newPassword = await promptTwice("New password", "Confirm new password");
  return { currentPassword, newPassword };
}

async function defaultPromptPassword(): Promise<string> {
  return unwrapPrompt(
    await p.password({
      message: "Master password",
      output: process.stderr,
      validate: (value) => (value ? undefined : "Required"),
    }),
    "Cancelled. No password was saved.",
  );
}

async function readBoundedStdin(
  stream: AsyncIterable<Uint8Array | string>,
  maxBytes: number,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    total += bytes.byteLength;
    if (total > maxBytes) {
      throw new PasswordCommandError(`Input exceeds ${maxBytes} bytes.`, "invalid_option");
    }
    chunks.push(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new PasswordCommandError("Input is not valid UTF-8.", "invalid_option");
  }
}

export const defaultPasswordDeps: PasswordCommandDeps = {
  hasSession: hasActiveSession,
  getFullUser: () => getApi().getFullUser(),
  async storeUserKeys(keys) {
    await getApi().withClient((client) =>
      client.mutation(api.userKey.storeUserKeys, {
        publicKey: keys.publicKey,
        encryptedPrivateKey: keys.encryptedPrivateKey,
        salt: keys.salt,
      }),
    );
  },
  async updatePassword(args) {
    await getApi().withClient((client) =>
      client.mutation(api.userKey.updatePassword, {
        newEncryptedPrivateKey: args.encryptedPrivateKey,
        newSalt: args.salt,
      }),
    );
  },
  savePassword,
  isKeychainAvailable,
  clearPassword,
  async cacheUserKeys(keys) {
    const db = await getUserKeyCacheDb();
    cacheUserKeys(db, keys);
  },
  promptInput: defaultPromptInput,
  promptPassword: defaultPromptPassword,
  promptFirstPassword: () =>
    promptTwice(
      "Master password",
      "Confirm master password",
      "Cancelled. No encryption keys were created.",
    ),
  stdinIsTTY: () => !!process.stdin.isTTY,
  readStdin: (maxBytes) => readBoundedStdin(stdinChunks(), maxBytes),
  now: () => Date.now(),
  exit: exitWithTelemetry,
};

export function parsePasswordChangeInput(text: string): PasswordChangeInput {
  if (!text.trim()) {
    throw new PasswordCommandError("No password input on stdin.", "invalid_option");
  }
  if (text.trimStart().startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PasswordCommandError(
        'Stdin must be valid JSON: {"currentPassword":"...","newPassword":"..."}.',
        "invalid_option",
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new PasswordCommandError(
        'Stdin JSON must include "currentPassword" and "newPassword" strings.',
        "invalid_option",
      );
    }
    const record = parsed as Record<string, unknown>;
    const currentPassword = record.currentPassword;
    const newPassword = record.newPassword;
    if (
      typeof currentPassword !== "string" ||
      currentPassword.length === 0 ||
      typeof newPassword !== "string" ||
      newPassword.length === 0
    ) {
      throw new PasswordCommandError(
        'Stdin JSON must include non-empty "currentPassword" and "newPassword" strings.',
        "invalid_option",
      );
    }
    return { currentPassword, newPassword };
  }

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length !== 2 || !lines[0] || !lines[1]) {
    throw new PasswordCommandError(
      'Stdin must be a JSON object {"currentPassword":"...","newPassword":"..."} or two lines (current password, then new password).',
      "invalid_option",
    );
  }
  return { currentPassword: lines[0], newPassword: lines[1] };
}

function parsePasswordJson(text: string): string {
  let parsed: { password?: unknown };
  try {
    parsed = JSON.parse(text) as { password?: unknown };
  } catch {
    // The parser can quote its input in its message, so that error must not get out.
    throw new PasswordCommandError(
      'Stdin must be valid JSON: {"password":"..."}. A password that starts with "{" needs this form.',
      "invalid_option",
    );
  }
  if (typeof parsed.password !== "string") {
    throw new PasswordCommandError(
      'Stdin JSON must include a "password" string.',
      "invalid_option",
    );
  }
  return parsed.password;
}

/** The password as it was sent: only the line break that ends the one-line form is removed. */
export function parsePasswordUnlockInput(text: string): string {
  const isJson = text.trimStart().startsWith("{");
  const password = isJson ? parsePasswordJson(text) : text.replace(/\r?\n$/, "");
  if (!password) throw new PasswordCommandError("No password on stdin.", "invalid_option");
  if (!isJson && /[\r\n]/.test(password)) {
    throw new PasswordCommandError(
      'Stdin must be a JSON object {"password":"..."} or one line with the password.',
      "invalid_option",
    );
  }
  return password;
}

/** Damaged key data is not a wrong password: a user would retry forever. */
function toDecryptFailure(err: unknown): PasswordCommandError {
  if (err instanceof CryptoError && err.code === "DECRYPTION_FAILED") {
    return new PasswordCommandError("Incorrect password.", "password_incorrect");
  }
  return new PasswordCommandError("Could not read the keys of this account.");
}

export async function changePasswordWithInput(
  input: PasswordChangeInput,
  deps: PasswordCommandDeps = defaultPasswordDeps,
): Promise<{ encryptedPrivateKey: string; salt: string }> {
  if (input.currentPassword === input.newPassword) {
    throw new PasswordCommandError(
      "New password must be different from current password.",
      "invalid_option",
    );
  }
  const validation = validatePassword(input.newPassword);
  if (!validation.isValid) {
    throw new PasswordCommandError(
      `New password does not meet requirements: ${validation.errors.join(", ")}`,
      "invalid_option",
    );
  }

  const user = await deps.getFullUser();
  if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
    throw new PasswordCommandError(NO_KEYS_MESSAGE, "no_keys");
  }

  let privateKey: CryptoKey;
  try {
    privateKey = await decryptPrivateKeyWithPassword(
      user.encryptedPrivateKey,
      input.currentPassword,
      user.salt,
    );
  } catch (err) {
    throw toDecryptFailure(err);
  }

  const newSalt = generateSalt();
  let newEncryptedPrivateKey: string;
  try {
    newEncryptedPrivateKey = await encryptPrivateKeyWithPassword(
      privateKey,
      input.newPassword,
      newSalt,
    );
  } catch {
    throw new PasswordCommandError("Failed to encrypt with new password.");
  }

  await deps.updatePassword({ encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt });
  await deps
    .cacheUserKeys({
      encryptedPrivateKey: newEncryptedPrivateKey,
      salt: newSalt,
      publicKey: user.publicKey,
      keysUpdatedAt: deps.now(),
    })
    .catch(() => {
      // The server has the new keys; a local cache miss only costs one extra fetch.
    });

  try {
    const saved = await deps.savePassword(input.newPassword, {
      userId: user.id,
      email: user.email,
    });
    // A keychain that is there and didn't take the new password still answers with the old one.
    // Without a keychain nothing is stored, so nothing is stale.
    if (saved === false && (await deps.isKeychainAvailable())) throw new Error("Not saved.");
  } catch {
    // The stored password no longer matches the keys, so drop it and require an unlock.
    await deps.clearPassword().catch(() => {});
    throw new PasswordCommandError(
      "Password changed, but it couldn't be saved on this device. Run `relic password unlock` to save the new password.",
      "password_not_saved",
    );
  }

  return { encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt };
}

function toPasswordFailure(err: unknown): Failure {
  if (err instanceof PasswordCommandError) return { code: err.code, message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  const parsed = parseConvexError(err);
  const code: JsonErrorCode = parsed.code === "INVALID_ARGUMENTS" ? "invalid_option" : "failed";
  return { code, message: parsed.message };
}

/** Whether the password comes from stdin. False means a hidden prompt. */
function readsStdin(
  options: { stdin?: boolean; json?: boolean },
  deps: Pick<PasswordCommandDeps, "stdinIsTTY">,
): boolean {
  if (!deps.stdinIsTTY()) return true;
  if (options.stdin) {
    throw new PasswordCommandError(
      "--stdin expects password input piped on stdin.",
      "invalid_option",
    );
  }
  if (options.json) {
    throw new PasswordCommandError(
      "--json needs --stdin or piped input; hidden prompts cannot be used with JSON output.",
      "invalid_option",
    );
  }
  return false;
}

export async function passwordChange(
  options: PasswordChangeOptions,
  deps: PasswordCommandDeps = defaultPasswordDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    if (!(await deps.hasSession())) {
      throw new PasswordCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
    }

    let input: PasswordChangeInput;
    if (readsStdin(options, deps)) {
      spinner.text = "Reading password from stdin...";
      input = parsePasswordChangeInput(await deps.readStdin(MAX_PASSWORD_INPUT_BYTES));
    } else {
      spinner.stop();
      input = await deps.promptInput();
      spinner.start("Changing password...");
    }

    spinner.text = "Verifying current password...";
    await changePasswordWithInput(input, deps);
    spinner.succeed("Password changed");
    trackEvent("cli_command_executed", { command: "password", action: "change", json });
    trackEvent("password_changed", { success: true });
    if (json) {
      spinner.stop();
      printJson({ status: "changed" });
    }
  } catch (err) {
    const failure = toPasswordFailure(err);
    if (json) {
      printJsonError(toJsonFailure(err, failure));
    } else if (failure.message.startsWith("Cancelled")) spinner.info(failure.message);
    else spinner.fail(failure.message);
    await deps.exit(1);
  }
}

/** Stores the password on this device once it has decrypted the private key of the account. */
async function unlockWithPassword(password: string, deps: PasswordCommandDeps): Promise<void> {
  const user = await deps.getFullUser();
  if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) {
    throw new PasswordCommandError(NO_KEYS_MESSAGE, "no_keys");
  }
  try {
    await decryptPrivateKeyWithPassword(user.encryptedPrivateKey, password, user.salt);
  } catch (err) {
    throw toDecryptFailure(err);
  }
  let saved: boolean | void;
  try {
    saved = await deps.savePassword(password, { userId: user.id, email: user.email });
  } catch {
    // An error of the storage could carry the password, so it is dropped.
    throw new PasswordCommandError("Could not save the password on this device.");
  }
  if (saved === false) {
    throw new PasswordCommandError(
      (await deps.isKeychainAvailable()) ? KEYCHAIN_REFUSED_MESSAGE : NO_KEYCHAIN_MESSAGE,
      "password_not_saved",
    );
  }
}

export async function passwordUnlock(
  options: PasswordUnlockOptions,
  deps: PasswordCommandDeps = defaultPasswordDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = json ? null : ora("Checking authentication...").start();
  try {
    if (!(await deps.hasSession())) {
      throw new PasswordCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
    }

    let password: string;
    if (readsStdin(options, deps)) {
      password = parsePasswordUnlockInput(await deps.readStdin(MAX_PASSWORD_INPUT_BYTES));
    } else {
      spinner?.stop();
      password = await deps.promptPassword();
      spinner?.start("Checking password...");
    }

    await unlockWithPassword(password, deps);
    trackEvent("cli_command_executed", { command: "password", action: "unlock", json });
    if (json) printJson({ status: "unlocked" });
    else spinner?.succeed("Password saved on this device");
  } catch (err) {
    const failure = toFailure(err);
    const { message } = failure;
    if (json) printJsonError(failure);
    else if (message.startsWith("Cancelled")) spinner?.info(message);
    else spinner?.fail(message);
    await deps.exit(1);
  }
}

/**
 * Creates the first keys of the account and stores their password on this device. False on a
 * device without a keychain, where the password stays in this process only.
 */
async function createFirstKeys(
  password: string,
  user: FullUser,
  deps: PasswordCommandDeps,
): Promise<boolean> {
  const validation = validatePassword(password);
  if (!validation.isValid) {
    throw new PasswordCommandError(
      `Password does not meet requirements: ${validation.errors.join(", ")}`,
      "invalid_option",
    );
  }

  let keys: SerializedKeyPair;
  try {
    keys = await createUserKeys(password);
  } catch {
    throw new PasswordCommandError("Could not create the encryption keys.");
  }

  try {
    await deps.storeUserKeys(keys);
  } catch (err) {
    // The server refuses this way when another device created the keys since the check.
    if (parseConvexError(err).code === "INVALID_OPERATION") {
      throw new PasswordCommandError(KEYS_EXIST_MESSAGE, "keys_exist");
    }
    throw err;
  }
  await deps.cacheUserKeys({ ...keys, keysUpdatedAt: deps.now() }).catch(() => {
    // The server has the keys; a local cache miss only costs one extra fetch.
  });

  try {
    const saved = await deps.savePassword(password, { userId: user.id, email: user.email });
    if (saved !== false) return true;
    // Without a keychain there is nowhere to save it. One that is there and refused is a failure.
    if (await deps.isKeychainAvailable()) throw new Error("Not saved.");
    return false;
  } catch {
    // An older stored password can't open the new keys, so it is dropped too.
    await deps.clearPassword().catch(() => {});
    throw new PasswordCommandError(
      "Encryption keys created, but the password couldn't be saved on this device. Run `relic password unlock` to save it.",
      "password_not_saved",
    );
  }
}

export async function passwordSet(
  options: PasswordSetOptions,
  deps: PasswordCommandDeps = defaultPasswordDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = json ? null : ora("Checking authentication...").start();
  try {
    if (!(await deps.hasSession())) {
      throw new PasswordCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
    }
    const fromStdin = readsStdin(options, deps);

    const user = await deps.getFullUser();
    // One of the two is enough for the server to refuse new keys.
    if (user.publicKey || user.encryptedPrivateKey) {
      throw new PasswordCommandError(KEYS_EXIST_MESSAGE, "keys_exist");
    }

    let password: string;
    if (fromStdin) {
      password = parsePasswordUnlockInput(await deps.readStdin(MAX_PASSWORD_INPUT_BYTES));
    } else {
      spinner?.stop();
      password = await deps.promptFirstPassword();
      spinner?.start("Creating encryption keys...");
    }

    // The login can change while the prompt waits, and the keys would go to the other account.
    if ((await deps.getFullUser()).id !== user.id) {
      throw new PasswordCommandError(
        "The signed-in account changed. Run `relic password set` again.",
      );
    }
    const saved = await createFirstKeys(password, user, deps);
    trackEvent("cli_command_executed", { command: "password", action: "set", json });
    trackEvent("password_setup_completed", { success: true });
    if (json) printJson({ status: "created" });
    else if (saved) spinner?.succeed("Encryption keys created and password saved on this device");
    else spinner?.succeed("Encryption keys created");
  } catch (err) {
    const failure = toFailure(err);
    const { message } = failure;
    if (json) printJsonError(failure);
    else if (message.startsWith("Cancelled")) spinner?.info(message);
    else spinner?.fail(message);
    await deps.exit(1);
  }
}

export interface PasswordHandlers {
  change(options: PasswordChangeOptions): Promise<void>;
  unlock(options: PasswordUnlockOptions): Promise<void>;
  set(options: PasswordSetOptions): Promise<void>;
}

const defaultHandlers: PasswordHandlers = {
  change: passwordChange,
  unlock: passwordUnlock,
  set: passwordSet,
};

const PASSWORD_HELP = `
Passwords are never accepted as command arguments. In a terminal, change asks for
the current password and the new password twice with hidden input. When stdin is
piped (or --stdin is passed), it reads either a JSON object:

  {"currentPassword":"...","newPassword":"..."}

or two lines: the current password, then the new password.

unlock checks your master password and saves it on this device. It asks for the
password once, or reads {"password":"..."} or one line from stdin.

set creates the encryption keys of an account that has none and saves the master
password on this device. It asks for the password twice, or reads stdin as unlock does.

The password is saved in the system keychain only: on a device without one, Relic
asks for it in a terminal when a command needs it.

Examples:
  $ relic password change
  $ printf '{"currentPassword":"...","newPassword":"..."}' | relic password change --stdin
  $ relic password change --stdin --json < password.json
  $ printf '{"password":"..."}' | relic password unlock --stdin
  $ printf '{"password":"..."}' | relic password set --stdin`;

export function registerPasswordCommands(
  program: Command,
  handlers: PasswordHandlers = defaultHandlers,
): void {
  const password = program
    .command("password")
    .description("Manage your master password")
    .addHelpText("after", PASSWORD_HELP);

  password
    .command("change")
    .description("Change your master password using a hidden prompt or stdin")
    .option("--stdin", "Read current and new passwords from stdin as JSON or two lines")
    .option("--json", "Output machine-readable JSON")
    .action((options: PasswordChangeOptions) => handlers.change(options));

  password
    .command("unlock")
    .description("Save your master password on this device using a hidden prompt or stdin")
    .option("--stdin", "Read the password from stdin as JSON or one line")
    .option("--json", "Output machine-readable JSON")
    .action((options: PasswordUnlockOptions) => handlers.unlock(options));

  password
    .command("set")
    .description(
      "Create your first encryption keys and master password using a hidden prompt or stdin",
    )
    .option("--stdin", "Read the password from stdin as JSON or one line")
    .option("--json", "Output machine-readable JSON")
    .action((options: PasswordSetOptions) => handlers.set(options));
}
