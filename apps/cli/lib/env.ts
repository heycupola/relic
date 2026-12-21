/** Relic's own credentials and config (RELIC_PASSWORD, RELIC_API_KEY, RELIC_SERVICE_TOKEN, ...). */
export function isRelicEnvVar(name: string): boolean {
  const upper = name.toUpperCase();
  return upper.startsWith("RELIC_") || upper.startsWith("_RELIC_");
}

export function stripRelicEnv(env: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || isRelicEnvVar(key)) continue;
    result[key] = value;
  }
  return result;
}

/** Parent environment (minus Relic credentials) underneath the secrets; secrets win on conflict. */
export function buildChildEnv(
  parentEnv: Record<string, string | undefined>,
  secrets: Record<string, string>,
): Record<string, string> {
  return { ...stripRelicEnv(parentEnv), ...secrets };
}

// Keep in sync with packages/runner/src/lib.rs: the default environment for a child.
const UNIX_ENV_KEYS: readonly string[] = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TZ",
];
const WINDOWS_ENV_KEYS: readonly string[] = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "USERNAME",
  "USERDOMAIN",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "ALLUSERSPROFILE",
  "PUBLIC",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "COMMONPROGRAMW6432",
  "COMPUTERNAME",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "PROCESSOR_IDENTIFIER",
  "PROCESSOR_LEVEL",
  "PROCESSOR_REVISION",
  "PSMODULEPATH",
  "TERM",
  "LANG",
  "TZ",
];

/** The runner's default child allowlist, for paths that wait for the child instead of execing. */
export function minimalEnv(
  parentEnv: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const keys = platform === "win32" ? WINDOWS_ENV_KEYS : UNIX_ENV_KEYS;
  const caseInsensitive = platform === "win32";
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(parentEnv)) {
    if (value === undefined) continue;
    const allowed = caseInsensitive
      ? keys.some((key) => key.toLowerCase() === name.toLowerCase())
      : keys.includes(name);
    if (allowed) result[name] = value;
  }
  return result;
}
