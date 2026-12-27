import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { isatty } from "node:tty";
import { PasswordPromptCancelledError } from "@repo/auth";
import type { Command } from "commander";
import { type Connection, ConnectError, connectionFor, connectionPrompt } from "../lib/connect";
import { runNativeConnection } from "../lib/connect-native";
import * as ui from "../lib/ui";
import { assessVaultItem } from "../lib/vault-health";
import type { VaultRecord } from "../lib/vault-store";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const USAGE = "Expected only `relic connect <id>` with a personal vault item UUID.";
const CANCELLED = "Cancelled. Nothing was opened.";
const TERMINAL_REQUIRED = "Connect requires a local, interactive macOS or Linux terminal.";
const DISALLOWED = [
  "RELIC_API_KEY",
  "RELIC_SERVICE_TOKEN",
  "RELIC_OIDC_TOKEN",
  "RELIC_PASSWORD",
  "CI",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CI_JOB_JWT_V2",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "BUILDKITE",
  "CIRCLECI",
  "JENKINS_URL",
  "TF_BUILD",
  "TEAMCITY_VERSION",
  "SSH_CLIENT",
  "SSH_CONNECTION",
  "SSH_TTY",
];

interface Terminal {
  fd: number;
  reply(prompt: string): string;
  close(): void;
}

export interface ConnectDeps {
  env: Record<string, string | undefined>;
  openTerminal(): Terminal | undefined;
  hasSession(): Promise<boolean>;
  getVaultItem(id: string): Promise<VaultRecord>;
  now(): number;
  run(target: Connection, tty: number): Promise<void>;
}

function openTerminal(): Terminal | undefined {
  if (!["darwin", "linux"].includes(process.platform) || ![0, 1, 2].every(isatty)) return;
  // Use the same controlling terminal for consent and client I/O, never a pipe.
  let fd: number;
  try {
    fd = openSync("/dev/tty", "r+");
  } catch {
    return;
  }
  if (!isatty(fd)) {
    closeSync(fd);
    return;
  }
  return {
    fd,
    reply(prompt) {
      if (writeSync(fd, prompt) !== Buffer.byteLength(prompt)) return "";
      const bytes = Buffer.alloc(32);
      const count = readSync(fd, bytes, 0, bytes.length, null);
      return bytes.toString("utf8", 0, count);
    },
    close: () => closeSync(fd),
  };
}

function checkExpiry(item: VaultRecord, now: number): void {
  if (assessVaultItem(item, now, 0).status === "overdue") {
    throw new ConnectError("This vault item has expired. Update it before connecting.");
  }
}

export async function connect(id: string, deps: ConnectDeps): Promise<void> {
  if (!UUID_V4.test(id)) throw new ConnectError(USAGE);
  if (DISALLOWED.some((name) => deps.env[name] !== undefined)) {
    throw new ConnectError(
      "Use your own local login without CI, SSH or Relic credentials in the environment.",
    );
  }
  const terminal = deps.openTerminal();
  if (!terminal) throw new ConnectError(TERMINAL_REQUIRED);
  try {
    if (!(await deps.hasSession())) throw new ConnectError("Run `relic login` first.");
    const item = await deps.getVaultItem(id);
    if (item.id !== id || !Number.isSafeInteger(item.revision) || item.revision < 1) {
      throw new ConnectError("Could not verify the selected vault item.");
    }
    const target = connectionFor(item);
    checkExpiry(item, deps.now());
    const answer = terminal.reply(
      `\n${connectionPrompt(target)}\nType "connect" to proceed once: `,
    );
    if (answer !== "connect\n") throw new ConnectError(CANCELLED);
    checkExpiry(item, deps.now());
    await deps.run(target, terminal.fd);
  } finally {
    terminal.close();
  }
}

export function connectFailure(err: unknown): string {
  return err instanceof ConnectError || err instanceof PasswordPromptCancelledError
    ? err.message
    : "Connection failed. Check the vault item, local clients and host trust settings.";
}

export function registerConnectCommands(program: Command): void {
  program
    .command("connect")
    .description("Open an interactive PostgreSQL or SSH session from your personal vault")
    .argument("<id>", "Personal vault item UUID")
    .allowExcessArguments(false)
    .allowUnknownOption(false)
    // Commander otherwise includes rejected options and extra arguments in its diagnostics.
    .configureOutput({ outputError: () => {} })
    .exitOverride((err) => {
      if (err.exitCode !== 0) err.message = USAGE;
      throw err;
    })
    .action(async (id: string) => {
      try {
        await connect(id, {
          env: process.env,
          openTerminal,
          hasSession: async () => (await import("../lib/cli")).hasActiveSession(),
          getVaultItem: async (ref) => (await import("../lib/vault-store")).getVaultItem(ref),
          now: Date.now,
          run: runNativeConnection,
        });
      } catch (err) {
        const message = connectFailure(err);
        if (message === CANCELLED || err instanceof PasswordPromptCancelledError) {
          ui.err.note(message);
        } else ui.err.fail(message);
        process.exitCode = 1;
      }
    });
}
