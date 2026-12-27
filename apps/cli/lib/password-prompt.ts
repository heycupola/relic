import { isatty } from "node:tty";
import * as p from "@clack/prompts";
import { type PasswordPromptRequest, setPasswordPrompt } from "@repo/auth";
import type { Command } from "commander";
import { isCi } from "./desktop-consent";
import { pauseSpinners } from "./spinner";
import * as ui from "./ui";

export interface PasswordPromptConditions {
  /** The name of the command, or null for `relic` alone. */
  command: string | null;
  json: boolean;
  stdinIsTTY: boolean;
  stderrIsTTY: boolean;
  ci: boolean;
}

/**
 * Whether a command may ask for the master password. `relic` alone opens the terminal UI, which
 * asks on its own screen, and `relic mcp` speaks its protocol on stdin.
 */
export function canAskForPassword(conditions: PasswordPromptConditions): boolean {
  const { command, json, stdinIsTTY, stderrIsTTY, ci } = conditions;
  return command !== null && command !== "mcp" && !json && stdinIsTTY && stderrIsTTY && !ci;
}

export async function promptForPassword({
  legacyFile,
}: PasswordPromptRequest): Promise<string | null> {
  const resumeSpinners = pauseSpinners();
  try {
    if (legacyFile) {
      ui.err.note(
        `${legacyFile} still holds a master password in plain text. It is deleted when you type that password here.`,
      );
    }
    const password = await p.password({
      message: "Master password",
      output: process.stderr,
      validate: (value) => (value ? undefined : "Required"),
    });
    return p.isCancel(password) ? null : password;
  } finally {
    resumeSpinners();
  }
}

export interface PasswordPromptDeps {
  // Not `process.stdin.isTTY`: a look at that stream can lose piped input, see `stdinChunks`.
  isatty(fd: number): boolean;
  isCi(): boolean;
  setPasswordPrompt: typeof setPasswordPrompt;
}

const defaultDeps: PasswordPromptDeps = { isatty, isCi: () => isCi(), setPasswordPrompt };

/** Lets the commands of `program` ask for the master password where there is no keychain. */
export function registerPasswordPrompt(
  program: Command,
  deps: PasswordPromptDeps = defaultDeps,
): void {
  program.hook("preAction", (_program, command) => {
    const canAsk = canAskForPassword({
      command: command === program ? null : command.name(),
      json: !!command.opts().json,
      stdinIsTTY: deps.isatty(0),
      stderrIsTTY: deps.isatty(2),
      ci: deps.isCi(),
    });
    if (canAsk) deps.setPasswordPrompt(promptForPassword);
  });
}
