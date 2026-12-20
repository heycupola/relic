export type SecretScope = "client" | "server" | "shared";

export interface RunTarget {
  environment: string;
  folder?: string;
  scope?: SecretScope;
  profile?: string;
}

export type ShellKind = "posix" | "powershell" | "cmd";

export class InvalidTargetError extends Error {}

/**
 * Profile names reach argv and, on Windows, a cmd.exe command line, so only
 * names that need no quoting and cannot be read as a flag are accepted.
 */
const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const PROTOTYPE_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), "prototype"]);

export function isProfileName(name: string): boolean {
  return PROFILE_NAME.test(name) && !PROTOTYPE_NAMES.has(name);
}

export function checkSelection(selection: {
  folder?: string;
  scope?: SecretScope;
  profile?: string;
}): void {
  if (selection.profile === undefined) return;
  if (!isProfileName(selection.profile)) {
    throw new InvalidTargetError(
      `"${selection.profile}" is not a valid Relic profile name. Use letters, digits, "-" and "_", starting with a letter or digit.`,
    );
  }
  if (selection.folder || selection.scope) {
    throw new InvalidTargetError(
      `Relic profile "${selection.profile}" can't be combined with "folder" or "scope". Use one or the other.`,
    );
  }
}

function targetFlags(target: RunTarget): string[] {
  checkSelection(target);
  const flags = ["-e", target.environment];
  if (target.profile !== undefined) flags.push("--profile", target.profile);
  if (target.folder) flags.push("-f", target.folder);
  if (target.scope) flags.push("-s", target.scope);
  return flags;
}

export function runArgs(target: RunTarget, command: string[]): string[] {
  return ["run", ...targetFlags(target), "--", ...command];
}

export function shellArgs(target: RunTarget): string[] {
  if (target.profile !== undefined) {
    throw new InvalidTargetError("`relic shell` doesn't take a profile. Use a Relic task instead.");
  }
  return ["shell", ...targetFlags(target)];
}

export function describeTarget(target: RunTarget): string {
  return target.profile ? `${target.environment} (profile ${target.profile})` : target.environment;
}

const SAFE_ARG = /^[\w@%+=:,./-]+$/;

export function quoteArg(arg: string, kind: ShellKind): string {
  if (arg === "--" && kind === "powershell") return "'--'";
  if (arg !== "" && SAFE_ARG.test(arg)) return arg;
  switch (kind) {
    case "posix":
      return `'${arg.replace(/'/g, `'\\''`)}'`;
    case "powershell":
      return `'${arg.replace(/'/g, "''")}'`;
    case "cmd":
      return `"${arg.replace(/"/g, '""')}"`;
  }
}

export function shellKindFor(platform: NodeJS.Platform, shellPath?: string): ShellKind {
  const shell = (shellPath ?? "").toLowerCase();
  if (/(^|[\\/])(pwsh|powershell)(\.exe)?$/.test(shell)) return "powershell";
  if (/(^|[\\/])cmd(\.exe)?$/.test(shell)) return "cmd";
  if (shell) return "posix";
  return platform === "win32" ? "powershell" : "posix";
}

/**
 * Builds a line to type into a shell. `command` is kept verbatim so the user's
 * own quoting, globs, and pipes keep working after the `--`.
 */
export function runCommandLine(
  cliPath: string,
  target: RunTarget,
  command: string,
  kind: ShellKind,
): string {
  const quotedCli = quoteArg(cliPath, kind);
  const invoke = kind === "powershell" && quotedCli !== cliPath ? `& ${quotedCli}` : quotedCli;
  const args = runArgs(target, []).map((arg) => quoteArg(arg, kind));
  return [invoke, ...args, command.trim()].join(" ");
}
