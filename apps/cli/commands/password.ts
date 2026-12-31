import * as p from "@clack/prompts";
import {
  type AccountWithKeys,
  assertNewPassword,
  cacheUserKeys,
  clearPassword,
  getUserKeyCacheDb,
  isKeychainAvailable,
  isPasswordFromEnv,
  loadRecoveryCopies,
  openWithRecoveryCode,
  rememberNewPassword,
  requireKeys,
  resetMasterPassword,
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
import { fingerprintPublicKey } from "../lib/access-request";
import {
  assertDesktopAllowed,
  type ConsentAction,
  DesktopConsentError,
  type DesktopFlags,
  guardedMode,
  isCi,
} from "../lib/desktop-consent";
import { type Failure, toFailure, toJsonFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import {
  createCodeAtTerminal,
  defaultRecoveryDeps,
  failRecovery,
  MAX_RECOVERY_INPUT_BYTES,
  promptRecoveryCode,
  readBoundedStdin,
  RecoveryCancelledError,
  RecoveryCommandError,
  type RecoveryDeps,
  requireOwnSession,
  requirePerson,
  requirePresence,
  toRecoveryFailure,
} from "../lib/recovery";
import ora from "../lib/spinner";
import { stdinChunks } from "../lib/stdin";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const MAX_PASSWORD_INPUT_BYTES = 16 * 1024;
const NO_KEYCHAIN_MESSAGE =
  "This device has no keychain that Relic can use, so the master password isn't saved. Relic asks for it in a terminal when a command needs it.";
const KEYCHAIN_REFUSED_MESSAGE =
  "The keychain of this device refused the master password, so it isn't saved. Unlock the keychain and run `relic password unlock` again.";
const KEYS_EXIST_MESSAGE =
  "This account already has encryption keys. Run `relic password unlock` to save its master password on this device.";

const RESET_CANCELLED_MESSAGE = "Cancelled. Your password was not changed.";
const INCORRECT_PASSWORD_MESSAGE =
  "Incorrect password. If you forgot it, run `relic password reset`.";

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
  updatePassword(args: {
    encryptedPrivateKey: string;
    salt: string;
    publicKey: string;
  }): Promise<void>;
  /** False when the keychain did not take it. */
  savePassword(password: string, account?: PasswordAccount): Promise<boolean | void>;
  isKeychainAvailable(): Promise<boolean>;
  clearPassword(): Promise<void>;
  cacheUserKeys(keys: CachedUserKeys): Promise<void>;
  promptInput(): Promise<PasswordChangeInput>;
  promptPassword(): Promise<string>;
  promptFirstPassword(): Promise<string>;
  /** Null when there is no terminal to show a recovery code on, or no person at it. */
  offerRecoveryCode: ((keys: SerializedKeyPair, password: string) => Promise<void>) | null;
  stdinIsTTY(): boolean;
  readStdin(maxBytes: number): Promise<string>;
  now(): number;
  exit(code: number): Promise<never>;
}

export class PasswordCommandError extends RecoveryCommandError {
  constructor(message: string, code?: JsonErrorCode) {
    super(message, code);
    this.name = "PasswordCommandError";
  }
}

function unwrapPrompt<T>(value: T, cancelled = RESET_CANCELLED_MESSAGE): Exclude<T, symbol> {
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

const LATER_MESSAGE = "You can make one at any time with `relic recovery create`.";

/**
 * The last step of the setup. The keys exist by now, so nothing that happens here can fail the
 * command: a person who skips it, or loses the connection, still has a working account.
 */
export async function offerRecoveryCode(
  { publicKey, encryptedPrivateKey, salt }: SerializedKeyPair,
  password: string,
  deps: Pick<RecoveryDeps, "backend" | "terminal"> = defaultRecoveryDeps,
  to: { out: ui.Printer; err: ui.Printer } = ui,
): Promise<void> {
  to.err.blank();
  to.err.hint(
    "Relic can't reset your master password. A recovery code lets you set a new one if you forget it.",
  );
  try {
    if (!(await deps.terminal.confirm("Make a recovery code now?", true))) {
      to.err.note(`Skipped. ${LATER_MESSAGE}`);
      return;
    }
    const privateKey = await decryptPrivateKeyWithPassword(encryptedPrivateKey, password, salt);
    await createCodeAtTerminal(privateKey, publicKey, false, deps, to.out);
  } catch (err) {
    const { message } = toRecoveryFailure(err);
    to.err[err instanceof RecoveryCancelledError ? "note" : "warn"](`${message} ${LATER_MESSAGE}`);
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
        publicKey: args.publicKey,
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
  get offerRecoveryCode() {
    return defaultRecoveryDeps.terminal.interactive && !isCi() ? offerRecoveryCode : null;
  },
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
    return new PasswordCommandError(INCORRECT_PASSWORD_MESSAGE, "password_incorrect");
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

  await deps.updatePassword({
    encryptedPrivateKey: newEncryptedPrivateKey,
    salt: newSalt,
    publicKey: user.publicKey,
  });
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
  if (err instanceof RecoveryCommandError) return { code: err.code, message: err.message };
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
 * Creates the first keys of the account and stores their password on this device. `saved` is false
 * on a device without a keychain, where the password stays in this process only.
 */
async function createFirstKeys(
  password: string,
  user: FullUser,
  deps: PasswordCommandDeps,
): Promise<{ keys: SerializedKeyPair; saved: boolean }> {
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
    if (saved !== false) return { keys, saved: true };
    // Without a keychain there is nowhere to save it. One that is there and refused is a failure.
    if (await deps.isKeychainAvailable()) throw new Error("Not saved.");
    return { keys, saved: false };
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
    const { keys, saved } = await createFirstKeys(password, user, deps);
    trackEvent("cli_command_executed", { command: "password", action: "set", json });
    trackEvent("password_setup_completed", { success: true });
    if (json) printJson({ status: "created" });
    else if (saved) spinner?.succeed("Encryption keys created and password saved on this device");
    else spinner?.succeed("Encryption keys created");
    const offer = fromStdin || json ? null : deps.offerRecoveryCode;
    if (offer) await offer(keys, password);
  } catch (err) {
    const failure = toFailure(err);
    const { message } = failure;
    if (json) printJsonError(failure);
    else if (message.startsWith("Cancelled")) spinner?.info(message);
    else spinner?.fail(message);
    await deps.exit(1);
  }
}

export interface PasswordResetOptions extends DesktopFlags {
  recoveryCode?: boolean;
}

export interface PasswordResetDeps extends RecoveryDeps {
  promptNewPassword(): Promise<string>;
  remember(account: AccountWithKeys, password: string): ReturnType<typeof rememberNewPassword>;
  isPasswordFromEnv(): boolean;
}

export const defaultPasswordResetDeps: PasswordResetDeps = {
  ...defaultRecoveryDeps,
  promptNewPassword: () => promptTwice("New master password", "Confirm new master password"),
  remember: (account, password) => rememberNewPassword(account, password),
  isPasswordFromEnv,
};

const RESET_NEEDS_PERSON = "Setting a new master password without a recovery code";
const DEVICE_LOCKED_MESSAGE =
  "This device can't open your encryption keys. Use your recovery code with `relic password reset --recovery-code`, or run `relic unlock` first.";
const NO_CODE_MESSAGE =
  "This account has no recovery code. Run `relic unlock` to open your secrets with another device or browser, then `relic password reset`.";
const NO_WAY_IN_MESSAGE =
  "This device can't open your encryption keys, and the account has no recovery code. Run `relic unlock` to open them with another device or browser, then reset the password.";

const personNeeded = () =>
  new DesktopConsentError(
    `${RESET_NEEDS_PERSON} needs a person. Run this command in a terminal, confirm it in Relic Desktop, or pass "recoveryCode" with --stdin.`,
    "approval_required",
  );

interface PasswordResetInput {
  newPassword: string;
  recoveryCode?: string;
  ticket?: string;
}

/** Reads `{"newPassword","recoveryCode"?}`, or `{"ticket","newPassword"}` from Relic Desktop. */
export function parsePasswordResetInput(text: string, desktop = false): PasswordResetInput {
  const shape = desktop
    ? '{"ticket":"...","newPassword":"..."}'
    : '{"newPassword":"...","recoveryCode":"..."}';
  const refuse = () =>
    new PasswordCommandError(`Stdin must be the JSON object ${shape}.`, "invalid_option");
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    // The parser can quote its input in its message, so that error must not get out.
    throw refuse();
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw refuse();
  const { newPassword, recoveryCode, ticket, ...others } = input as Record<string, unknown>;
  if (typeof newPassword !== "string" || !newPassword || Object.keys(others).length > 0) {
    throw refuse();
  }
  if (desktop) {
    if (typeof ticket !== "string" || !ticket || recoveryCode !== undefined) throw refuse();
    return { newPassword, ticket };
  }
  if (ticket !== undefined) throw refuse();
  if (recoveryCode === undefined || recoveryCode === null) return { newPassword };
  if (typeof recoveryCode !== "string" || !recoveryCode) throw refuse();
  return { newPassword, recoveryCode };
}

type Opened = { account: AccountWithKeys; privateKey: CryptoKey };

async function finishReset(
  { account, privateKey }: Opened,
  newPassword: string,
  resetWith: "recovery_code" | "device",
  json: boolean,
  deps: PasswordResetDeps,
): Promise<void> {
  const spinner = json ? null : ora("Setting the new master password...").start();
  let kept: Awaited<ReturnType<typeof rememberNewPassword>>;
  try {
    const updated = await resetMasterPassword(deps.backend, {
      account,
      privateKey,
      newPassword,
      resetWith,
    });
    kept = await deps.remember(updated, newPassword);
  } finally {
    spinner?.stop();
  }
  trackEvent("cli_command_executed", { command: "password", action: "reset", json });
  trackEvent("password_changed", { success: true });
  if (kept === "refused") {
    throw new PasswordCommandError(
      "New master password set, but it couldn't be saved on this device. Run `relic password unlock` to save it.",
      "password_not_saved",
    );
  }
  if (json) {
    printJson({ status: "reset" });
    return;
  }
  ui.err.ok(
    kept === "saved"
      ? "New master password set and saved on this device"
      : "New master password set",
  );
  ui.err.detail("Your other devices need it too: run `relic password unlock` on each of them.");
  if (resetWith === "recovery_code") ui.err.detail("Your recovery code still works.");
  if (deps.isPasswordFromEnv()) {
    ui.err.warn("RELIC_PASSWORD still holds the old master password. Change it, or unset it.");
  }
}

/** With the code from stdin: whoever has it needs no other proof. */
async function resetWithPipedCode(
  { newPassword, recoveryCode }: PasswordResetInput,
  json: boolean,
  deps: PasswordResetDeps,
): Promise<void> {
  assertNewPassword(newPassword);
  await requireOwnSession(deps);
  const opened = await openWithRecoveryCode(deps.backend, recoveryCode!);
  await finishReset(opened, newPassword, "recovery_code", json, deps);
}

async function resetWithTypedCode(
  deps: PasswordResetDeps,
  { deviceIsLocked = false } = {},
): Promise<void> {
  const loading = ora("Loading...").start();
  try {
    // Nobody should type a long code only to read that there is none.
    const account = requireKeys(await deps.backend.getAccount());
    const { recoveryCode } = await loadRecoveryCopies(deps.backend, account.publicKey);
    if (!recoveryCode) {
      throw deviceIsLocked
        ? new PasswordCommandError(NO_WAY_IN_MESSAGE, "password_required")
        : new PasswordCommandError(NO_CODE_MESSAGE, "no_recovery_code");
    }
  } finally {
    loading.stop();
  }
  if (deviceIsLocked) {
    ui.err.note("This device can't open your encryption keys. Use your recovery code.");
  }
  const code = await promptRecoveryCode(deps.terminal);
  if (code === null) throw new RecoveryCancelledError(RESET_CANCELLED_MESSAGE);
  const spinner = ora("Checking the recovery code...").start();
  const opened = await openWithRecoveryCode(deps.backend, code).finally(() => spinner.stop());
  await finishReset(opened, await deps.promptNewPassword(), "recovery_code", false, deps);
}

async function resetFromDesktop(
  mode: "review" | "desktop",
  deps: PasswordResetDeps,
): Promise<void> {
  let input: PasswordResetInput | null = null;
  if (mode === "desktop") {
    assertDesktopAllowed(deps.env as NodeJS.ProcessEnv);
    if (deps.terminal.stdinIsTTY) {
      throw new PasswordCommandError(
        "--desktop needs the ticket piped on stdin.",
        "invalid_option",
      );
    }
    const text = await deps.terminal.readStdin(MAX_RECOVERY_INPUT_BYTES);
    input = parsePasswordResetInput(text, true);
    assertNewPassword(input.newPassword);
  }
  await requireOwnSession(deps);
  const account = requireKeys(await deps.backend.getAccount());
  const privateKey = await deps.openWithDevice(account);
  if (!privateKey) throw new PasswordCommandError(DEVICE_LOCKED_MESSAGE, "password_required");
  const action: ConsentAction = {
    kind: "password.reset",
    accountId: account.id,
    email: account.email ?? "",
    keyFingerprint: await fingerprintPublicKey(account.publicKey),
  };
  if (!input) {
    printJson({ action });
    return;
  }
  await deps.requestConsent(action, input.ticket!);
  await finishReset({ account, privateKey }, input.newPassword, "device", true, deps);
}

async function resetAtTerminal(deps: PasswordResetDeps): Promise<void> {
  await requireOwnSession(deps);
  const spinner = ora("Loading...").start();
  let account: AccountWithKeys;
  let privateKey: CryptoKey | null;
  try {
    account = requireKeys(await deps.backend.getAccount());
    privateKey = await deps.openWithDevice(account);
  } finally {
    spinner.stop();
  }
  if (!privateKey) {
    await resetWithTypedCode(deps, { deviceIsLocked: true });
    return;
  }
  requirePresence(deps);
  const newPassword = await deps.promptNewPassword();
  await finishReset({ account, privateKey }, newPassword, "device", false, deps);
}

async function resetPassword(
  options: PasswordResetOptions,
  deps: PasswordResetDeps,
): Promise<void> {
  const { terminal } = deps;
  const json = !!options.json;
  if (options.desktop || options.review) {
    if (options.recoveryCode) {
      throw new PasswordCommandError(
        "--recovery-code needs no confirmation, so it can't be used with --desktop or --review.",
        "invalid_option",
      );
    }
    const mode = guardedMode(options, RESET_NEEDS_PERSON);
    if (mode !== "terminal") await resetFromDesktop(mode, deps);
    return;
  }

  if (options.stdin || (options.recoveryCode && !terminal.stdinIsTTY)) {
    if (terminal.stdinIsTTY) {
      throw new PasswordCommandError("--stdin expects JSON piped on stdin.", "invalid_option");
    }
    const input = parsePasswordResetInput(await terminal.readStdin(MAX_RECOVERY_INPUT_BYTES));
    if (!input.recoveryCode) {
      throw options.recoveryCode
        ? new PasswordCommandError('Stdin JSON must include "recoveryCode".', "invalid_option")
        : personNeeded();
    }
    await resetWithPipedCode(input, json, deps);
    return;
  }

  if (options.recoveryCode) {
    if (json) {
      throw new PasswordCommandError(
        "--json needs --stdin or piped input; hidden prompts cannot be used with JSON output.",
        "invalid_option",
      );
    }
    requirePerson("Typing a recovery code", deps);
    await requireOwnSession(deps);
    await resetWithTypedCode(deps);
    return;
  }

  if (json) throw personNeeded();
  requirePerson(RESET_NEEDS_PERSON, deps);
  await resetAtTerminal(deps);
}

export async function passwordReset(
  options: PasswordResetOptions,
  deps: PasswordResetDeps = defaultPasswordResetDeps,
): Promise<void> {
  try {
    await resetPassword(options, deps);
  } catch (err) {
    await failRecovery(err, options.json, deps);
  }
}

export interface PasswordHandlers {
  change(options: PasswordChangeOptions): Promise<void>;
  unlock(options: PasswordUnlockOptions): Promise<void>;
  set(options: PasswordSetOptions): Promise<void>;
  reset(options: PasswordResetOptions): Promise<void>;
}

const defaultHandlers: PasswordHandlers = {
  change: passwordChange,
  unlock: passwordUnlock,
  set: passwordSet,
  reset: passwordReset,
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
In a terminal it then offers to make a recovery code.

reset sets a new master password when you forgot the old one. It needs your secrets
to be open on this device, or your recovery code. Your secrets, your recovery code
and your passkeys stay as they are. With --stdin it reads:

  {"newPassword":"...","recoveryCode":"..."}

The password is saved in the system keychain only: on a device without one, Relic
asks for it in a terminal when a command needs it.

Examples:
  $ relic password change
  $ printf '{"currentPassword":"...","newPassword":"..."}' | relic password change --stdin
  $ relic password change --stdin --json < password.json
  $ relic password reset
  $ relic password reset --recovery-code
  $ relic password reset --recovery-code --stdin --json < reset.json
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

  password
    .command("reset")
    .description("Set a new master password without the old one")
    .option("--recovery-code", "Use your recovery code instead of this device")
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the new password and the recovery code from stdin as JSON")
    .option("--json", "Output machine-readable JSON")
    .action((options: PasswordResetOptions) => handlers.reset(options));
}
