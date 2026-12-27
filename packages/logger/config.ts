import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, posix, resolve, win32 } from "node:path";

const DIR_NAME = process.env.DEV === "true" ? "relic-dev" : "relic";

export function resolveConfigDir(
  dirName: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (platform === "win32") {
    return win32.join(env.APPDATA || win32.join(home, "AppData", "Roaming"), dirName);
  }
  return posix.join(home, ".config", dirName);
}

const CONFIG_DIR = resolveConfigDir(DIR_NAME);

const LOGS_DIR = resolve(CONFIG_DIR, "logs");
const TELEMETRY_FILE = resolve(CONFIG_DIR, "telemetry.json");

// Earlier CLIs saved the file without a version, and could do so with no terminal for the notice.
const TELEMETRY_VERSION = 2;

/** What a person reads once when an earlier CLI had saved telemetry as on. */
export const TELEMETRY_TURNED_OFF_NOTICE =
  "Telemetry is off. An earlier version could turn it on before its notice was shown, so that setting is no longer used. Run `relic telemetry enable` to turn it on.";

const DEFAULT_DEV_LOG = resolve(LOGS_DIR, "debug.log");
const DEFAULT_PROD_LOG = resolve(LOGS_DIR, "relic.log");

export type LogLevel = "debug" | "info" | "warn" | "error" | "off";

export interface LoggerConfig {
  level: LogLevel;
  logFile: string;
  isDev: boolean;
  isCI: boolean;
  telemetryEnabled: boolean;
  telemetryProxyUrl: string;
  posthogApiKey: string;
}

function isDev(): boolean {
  return process.env.DEV === "true";
}

function isCI(): boolean {
  return process.env.CI === "true" || !!process.env.CI;
}

function parseLevel(): LogLevel {
  const env = process.env.RELIC_LOG?.toLowerCase();
  if (env && ["debug", "info", "warn", "error", "off"].includes(env)) {
    return env as LogLevel;
  }
  return isDev() ? "info" : "warn";
}

function readTelemetryFile(): { enabled: boolean; isEarlier: boolean } | null {
  try {
    if (!existsSync(TELEMETRY_FILE)) return null;
    const data = JSON.parse(readFileSync(TELEMETRY_FILE, "utf-8"));
    if (typeof data.enabled !== "boolean") return null;
    const isCurrent = typeof data.version === "number" && data.version >= TELEMETRY_VERSION;
    return { enabled: data.enabled, isEarlier: !isCurrent };
  } catch {
    return null;
  }
}

function isTelemetryEnabled(): boolean {
  if (process.env.RELIC_TELEMETRY === "false") return false;
  if (isCI()) return false;
  if (isDev()) return false;
  // The preference is saved with the notice, so without one nobody has seen the notice.
  return getTelemetryPreference() === true;
}

export function getConfig(): LoggerConfig {
  return {
    level: parseLevel(),
    logFile: process.env.RELIC_LOG_FILE || (isDev() ? DEFAULT_DEV_LOG : DEFAULT_PROD_LOG),
    isDev: isDev(),
    isCI: isCI(),
    telemetryEnabled: isTelemetryEnabled(),
    telemetryProxyUrl: process.env.RELIC_TELEMETRY_URL || "https://telemetry.withrelic.com",
    posthogApiKey: process.env.RELIC_POSTHOG_KEY || "",
  };
}

export function ensureLogDir(filePath: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function saveTelemetryPreference(enabled: boolean): void {
  try {
    const dir = dirname(TELEMETRY_FILE);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(TELEMETRY_FILE, JSON.stringify({ enabled, version: TELEMETRY_VERSION }, null, 2));
  } catch {
    // NOTE: Best-effort
  }
}

/** The choice that counts, or null without one. "On" from an earlier CLI counts as off. */
export function getTelemetryPreference(): boolean | null {
  const saved = readTelemetryFile();
  if (!saved) return null;
  return saved.enabled && !saved.isEarlier;
}

/**
 * The notice that this run has to show before it saves the preference. A run whose stderr is not
 * a terminal, or a run in CI, owes none, because nobody would see it.
 */
export function pendingTelemetryNotice(
  stderr: { isTTY?: boolean } = process.stderr,
): "first-run" | "turned-off" | null {
  if (!stderr.isTTY || isCI()) return null;
  const saved = readTelemetryFile();
  if (!saved) return "first-run";
  return saved.enabled && saved.isEarlier ? "turned-off" : null;
}

export function getConfigDir(): string {
  return CONFIG_DIR;
}

export function getLogsDir(): string {
  return LOGS_DIR;
}
