import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";

/**
 * `unavailable` means that this computer has no login password that Relic can have checked: on
 * Windows, for root, and for a user without a password.
 */
export type Presence = "confirmed" | "refused" | "unavailable";

/** Fixed paths: a program earlier in the PATH could say yes to anything. */
const SU_PATHS = ["/usr/bin/su", "/bin/su", "/run/wrappers/bin/su"];
const PASSWD_PATH = "/usr/bin/passwd";
const ID_PATHS = ["/usr/bin/id", "/bin/id", "/run/current-system/sw/bin/id"];
const ATTEMPTS = 3;
const SETUID = 0o4000;

export interface PresenceDeps {
  platform: NodeJS.Platform;
  uid(): number;
  /** `su` when it can check a password: owned by root and running as root. */
  findSu(): string | null;
  /** The output of a program, or null when it could not say. */
  read(command: string, args: string[]): string | null;
  /** Runs a program on this terminal and returns its exit code, null after a signal. */
  run(command: string, args: string[]): number | null;
  say(text: string): void;
}

const defaultDeps: PresenceDeps = {
  platform: process.platform,
  uid: () => process.getuid?.() ?? 0,
  findSu: () =>
    SU_PATHS.find((path) => {
      const file = statSync(path, { throwIfNoEntry: false });
      return file?.uid === 0 && (file.mode & SETUID) !== 0;
    }) ?? null,
  read: (command, args) => {
    const { status, stdout } = spawnSync(command, args, {
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf-8",
    });
    return status === 0 ? stdout : null;
  },
  // Blocks on purpose: nothing else may read the terminal while a password is typed.
  run: (command, args) => spawnSync(command, args, { stdio: "inherit", cwd: "/" }).status,
  say: (text) => void process.stderr.write(text),
};

/**
 * From the user ID. Bun's `userInfo()` takes the name from `$USER`, which a program can set to an
 * account whose password it knows.
 */
function usernameOf(deps: PresenceDeps): string | null {
  for (const path of ID_PATHS) {
    const name = deps.read(path, ["-un"])?.trim();
    if (name) return name;
  }
  return null;
}

/** Debian and Ubuntu tell a user the state of their own password. Elsewhere this says nothing. */
function hasNoPassword(username: string, deps: PresenceDeps): boolean {
  if (deps.platform !== "linux") return false;
  const state = deps.read(PASSWD_PATH, ["-S", username])?.trim().split(/\s+/)[1];
  return state === "L" || state === "LK" || state === "NP";
}

/**
 * Has the operating system ask for the login password, so that a program that only imitates a
 * terminal gets no further. Relic never sees what is typed. Call it before anything that turns the
 * key on this device into something that works elsewhere: a recovery code, a new master password,
 * or the key for another device.
 */
export function confirmPresence(deps: Partial<PresenceDeps> = {}): Presence {
  const all = { ...defaultDeps, ...deps };
  if (all.platform !== "linux" && all.platform !== "darwin") return "unavailable";
  // `su` asks root for nothing.
  if (all.uid() === 0) return "unavailable";
  const su = all.findSu();
  const username = usernameOf(all);
  if (!su || !username || hasNoPassword(username, all)) return "unavailable";

  // The person's own shell could be one that refuses to run a command.
  const shell = all.platform === "linux" ? ["-s", "/bin/sh"] : [];
  all.say(
    "\nTo go on, type the login password of this computer. Your system checks it, and Relic doesn't see it.\n",
  );
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const code = all.run(su, [...shell, username, "-c", "exit 0"]);
    if (code === 0) return "confirmed";
    if (code === null) return "refused";
  }
  return "refused";
}

export const NOT_CONFIRMED_MESSAGE =
  "The login password wasn't confirmed, so nothing was changed. If this account has no login password, use your recovery code or Relic Desktop.";
