import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  flushTelemetry,
  getConfigDir,
  getTelemetryPreference,
  trackError,
  trackEvent,
} from "@repo/logger";

const FLUSH_TIMEOUT_MS = 2_000;
const ONBOARDING_FILE = "onboarding.json";

interface OnboardingState {
  loginAt?: number;
  firstRunAt?: number;
}

interface OnboardingOptions {
  configDir?: string;
  now?: number;
  enabled?: boolean;
}

function onboardingFilePath(configDir: string): string {
  return resolve(configDir, ONBOARDING_FILE);
}

function readOnboardingState(configDir: string): OnboardingState {
  try {
    const filePath = onboardingFilePath(configDir);
    if (!existsSync(filePath)) return {};
    const data = JSON.parse(readFileSync(filePath, "utf-8")) as unknown;
    if (typeof data !== "object" || data === null) return {};
    const record = data as Record<string, unknown>;
    const state: OnboardingState = {};
    if (
      typeof record.loginAt === "number" &&
      Number.isFinite(record.loginAt) &&
      record.loginAt >= 0
    ) {
      state.loginAt = record.loginAt;
    }
    if (
      typeof record.firstRunAt === "number" &&
      Number.isFinite(record.firstRunAt) &&
      record.firstRunAt >= 0
    ) {
      state.firstRunAt = record.firstRunAt;
    }
    return state;
  } catch {
    return {};
  }
}

function writeOnboardingState(configDir: string, state: OnboardingState): void {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    writeFileSync(onboardingFilePath(configDir), JSON.stringify(state), { mode: 0o600 });
  } catch {
    // Best-effort: onboarding timing must never affect the command.
  }
}

/** Mirrors the logger's telemetry gate so no timing is stored without consent. */
export function isOnboardingTelemetryEnabled(
  env: NodeJS.ProcessEnv = process.env,
  preference: boolean | null = getTelemetryPreference(),
): boolean {
  if (env.RELIC_TELEMETRY === "false") return false;
  if (env.CI || env.DEV === "true") return false;
  // Without a saved choice nobody has seen the notice yet.
  return preference === true;
}

/**
 * Remembers when `relic login` succeeded so the first successful run can report elapsed time.
 * Only timestamps are stored; no secret names, values, or account details.
 */
export function recordLoginForOnboarding(options: OnboardingOptions = {}): void {
  try {
    if (!(options.enabled ?? isOnboardingTelemetryEnabled())) return;
    const configDir = options.configDir ?? getConfigDir();
    const state = readOnboardingState(configDir);
    if (state.firstRunAt !== undefined) return;
    writeOnboardingState(configDir, { ...state, loginAt: options.now ?? Date.now() });
  } catch {
    // Best-effort.
  }
}

/**
 * Sends `cli_first_run_completed` once with only the elapsed time from `relic login` to the
 * first successful `relic run`. The state is still marked when telemetry is off so a later run
 * cannot report a stale duration.
 */
export function trackFirstSuccessfulRun(
  options: OnboardingOptions & {
    track?: (event: string, properties?: Record<string, unknown>) => void;
  } = {},
): boolean {
  try {
    const configDir = options.configDir ?? getConfigDir();
    const state = readOnboardingState(configDir);
    if (state.firstRunAt !== undefined || state.loginAt === undefined) return false;

    const now = options.now ?? Date.now();
    const durationMs = Math.max(0, now - state.loginAt);
    if (options.enabled ?? isOnboardingTelemetryEnabled()) {
      const track = options.track ?? trackEvent;
      track("cli_first_run_completed", { duration_ms: durationMs });
    }
    writeOnboardingState(configDir, { firstRunAt: now });
    return true;
  } catch {
    return false;
  }
}

/** Reduces stack frames to file basenames so absolute paths (and usernames) are never sent. */
export function sanitizeStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  return stack.replace(/(?:file:\/\/)?(?:[A-Za-z]:)?[\\/][^\s():]*[\\/]([^\s\\/():]+)/g, "$1");
}

export function trackCliError(error: unknown, context: Record<string, unknown> = {}): void {
  const stack = error instanceof Error ? sanitizeStack(error.stack) : undefined;
  trackError("cli", error, { ...context, stack });
}

/** Sends queued telemetry, waiting at most `FLUSH_TIMEOUT_MS`. Never throws. */
export async function flushQueuedTelemetry(): Promise<void> {
  try {
    await Promise.race([
      flushTelemetry(),
      new Promise<void>((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS).unref()),
    ]);
  } catch {
    // telemetry must never block or change the exit code
  }
}

/** `process.exit` skips `beforeExit`, so queued telemetry must be flushed explicitly first. */
export async function exitWithTelemetry(code: number): Promise<never> {
  await flushQueuedTelemetry();
  process.exit(code);
}
