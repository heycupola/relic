import * as p from "@clack/prompts";
import {
  cacheUserKeys,
  clearPassword,
  getUserKeyCacheDb,
  savePassword,
  validatePassword,
  type CachedUserKeys,
  type PasswordAccount,
} from "@repo/auth";
import { api } from "@repo/backend";
import {
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  generateSalt,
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
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";

const MAX_PASSWORD_INPUT_BYTES = 16 * 1024;

export interface PasswordChangeInput {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordChangeOptions {
  stdin?: boolean;
  json?: boolean;
}

export interface PasswordCommandDeps {
  hasSession(): Promise<boolean>;
  getFullUser(): Promise<FullUser>;
  updatePassword(args: { encryptedPrivateKey: string; salt: string }): Promise<void>;
  savePassword(password: string, account?: PasswordAccount): Promise<void>;
  clearPassword(): Promise<void>;
  cacheUserKeys(keys: CachedUserKeys): Promise<void>;
  promptInput(): Promise<PasswordChangeInput>;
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

function unwrapPrompt<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value))
    throw new PasswordCommandError("Cancelled. Your password was not changed.", "failed");
  return value as Exclude<T, symbol>;
}

async function defaultPromptInput(): Promise<PasswordChangeInput> {
  const output = process.stderr;
  const required = (value: string | undefined) => (value ? undefined : "Required");
  const currentPassword = unwrapPrompt(
    await p.password({ message: "Current password", output, validate: required }),
  );
  const newPassword = unwrapPrompt(
    await p.password({
      message: "New password",
      output,
      validate: (value) => {
        if (!value) return "Required";
        const validation = validatePassword(value);
        return validation.isValid ? undefined : validation.errors.join(", ");
      },
    }),
  );
  unwrapPrompt(
    await p.password({
      message: "Confirm new password",
      output,
      validate: (value) => (value === newPassword ? undefined : "Passwords do not match"),
    }),
  );
  return { currentPassword, newPassword };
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
  async updatePassword(args) {
    await getApi().withClient((client) =>
      client.mutation(api.userKey.updatePassword, {
        newEncryptedPrivateKey: args.encryptedPrivateKey,
        newSalt: args.salt,
      }),
    );
  },
  savePassword,
  clearPassword,
  async cacheUserKeys(keys) {
    const db = await getUserKeyCacheDb();
    cacheUserKeys(db, keys);
  },
  promptInput: defaultPromptInput,
  stdinIsTTY: () => !!process.stdin.isTTY,
  readStdin: (maxBytes) => readBoundedStdin(process.stdin, maxBytes),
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
    throw new PasswordCommandError(NO_KEYS_MESSAGE);
  }

  let privateKey: CryptoKey;
  try {
    privateKey = await decryptPrivateKeyWithPassword(
      user.encryptedPrivateKey,
      input.currentPassword,
      user.salt,
    );
  } catch {
    throw new PasswordCommandError("Incorrect password.");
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
    await deps.savePassword(input.newPassword, { userId: user.id, email: user.email });
  } catch {
    // The stored password no longer matches the keys, so drop it and require an unlock.
    await deps.clearPassword().catch(() => {});
    throw new PasswordCommandError(
      "Password changed, but it couldn't be saved on this device. Unlock with your new password.",
    );
  }

  return { encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt };
}

function toPasswordFailure(err: unknown): { code: JsonErrorCode; message: string } {
  if (err instanceof PasswordCommandError) return { code: err.code, message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  const parsed = parseConvexError(err);
  const code: JsonErrorCode = parsed.code === "INVALID_ARGUMENTS" ? "invalid_option" : "failed";
  return { code, message: parsed.message };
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
    if (options.stdin || !deps.stdinIsTTY()) {
      if (options.stdin && deps.stdinIsTTY()) {
        throw new PasswordCommandError(
          "--stdin expects password input piped on stdin.",
          "invalid_option",
        );
      }
      spinner.text = "Reading password from stdin...";
      input = parsePasswordChangeInput(await deps.readStdin(MAX_PASSWORD_INPUT_BYTES));
    } else {
      if (json) {
        throw new PasswordCommandError(
          "--json needs --stdin or piped input; hidden prompts cannot be used with JSON output.",
          "invalid_option",
        );
      }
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
    if (json) printJsonError(failure.code, failure.message);
    else if (failure.message.startsWith("Cancelled")) spinner.info(failure.message);
    else spinner.fail(failure.message);
    await deps.exit(1);
  }
}

export interface PasswordHandlers {
  change(options: PasswordChangeOptions): Promise<void>;
}

const defaultHandlers: PasswordHandlers = {
  change: passwordChange,
};

const PASSWORD_HELP = `
Passwords are never accepted as command arguments. In a terminal, relic asks for
the current password and the new password twice with hidden input. When stdin is
piped (or --stdin is passed), it reads either a JSON object:

  {"currentPassword":"...","newPassword":"..."}

or two lines: the current password, then the new password.

Examples:
  $ relic password change
  $ printf '{"currentPassword":"...","newPassword":"..."}' | relic password change --stdin
  $ relic password change --stdin --json < password.json`;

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
}
