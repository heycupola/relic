import { AuthenticationError, AuthNetworkError, validateSession } from "@repo/auth";
import { ConvexError } from "convex/values";
import { findConfig } from "./config";
import type { Ora } from "./spinner";
import { exitWithTelemetry } from "./telemetry";
import { err, type Printer } from "./ui";

export const NOT_LOGGED_IN_MESSAGE = "Not logged in. Run `relic login` first.";
// The Mac app and the Raycast extension recognize these sentences by their first words, so those
// stay. Each names a command, because the standalone binary has no terminal UI to send people to.
export const NO_PASSWORD_MESSAGE =
  "No password set on this device. Run `relic password unlock` to save your master password.";
export const NO_KEYS_MESSAGE = "No encryption keys found. Run `relic password set` to create them.";
/** The wording of `relic import`. */
export const NO_PASSWORD_AVAILABLE_MESSAGE =
  "No password available. Run `relic password unlock` to save your master password on this device.";
/** `relic history --reveal` had a wording of its own. */
export const NO_KEYS_HISTORY_MESSAGE = NO_KEYS_MESSAGE;
export const PROJECT_ID_REQUIRED_MESSAGE =
  "Project ID is required. Use `--project <id>`, set `RELIC_PROJECT_ID`, or run `relic init`.";

export function getErrorMessage(err: unknown, fallback?: string): string {
  if (err instanceof Error) return err.message;
  return fallback ?? String(err);
}

/** What the server put into its error: a code, a message, and sometimes more. */
export function convexErrorData(err: unknown): Record<string, unknown> | null {
  if (!(err instanceof ConvexError)) return null;
  let data = err.data;
  while (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      break;
    }
  }
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

export function parseConvexError(err: unknown): { code?: string; message: string } {
  const data = convexErrorData(err) as { code?: string; message?: string } | null;
  if (data && err instanceof Error)
    return { code: data.code, message: data.message ?? err.message };
  return { message: getErrorMessage(err) };
}

export function formatRunErrorMessage(err: unknown): string {
  const parsed = parseConvexError(err);
  if (parsed.code === "ENVIRONMENT_NOT_FOUND") {
    const base = parsed.message.trim().replace(/[.!?]+$/, "");
    return `${base}. Open the TUI with \`relic\` to create it, or use \`relic run -e <name>\` with an existing environment.`;
  }
  return parsed.message;
}

/** True only for real authentication failures (local session/JWT or a backend UNAUTHORIZED). */
export function isAuthError(err: unknown): boolean {
  // A refresh that could not reach the server says nothing about the session.
  if (err instanceof AuthNetworkError) return false;
  if (err instanceof AuthenticationError) return true;
  return parseConvexError(err).code === "UNAUTHORIZED";
}

export async function hasActiveSession(): Promise<boolean> {
  const session = await validateSession();
  return session.isValid && !session.isExpired;
}

/** Says it on stderr, or on the stream a command already reports to. */
export function printNotLoggedIn(to: Printer = err): void {
  to.fail(NOT_LOGGED_IN_MESSAGE);
}

export function resolveProjectIdFromEnv(projectId?: string): string | null {
  return projectId || process.env.RELIC_PROJECT_ID || null;
}

export async function resolveProjectIdWithConfig(projectId?: string): Promise<string | null> {
  const explicit = resolveProjectIdFromEnv(projectId);
  if (explicit) return explicit;
  const configResult = await findConfig();
  return configResult?.config.project_id ?? null;
}

export async function failWithUpgradePrompt(
  spinner: Ora,
  message: string,
  upgradeUrl: string,
): Promise<never> {
  spinner.fail(message);

  if (process.stdin.isTTY) {
    const readline = await import("node:readline");
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    err.detail(`Press Enter to open ${upgradeUrl}, or Ctrl+C to exit`);
    await new Promise<void>((resolve) =>
      rl.once("line", () => {
        rl.close();
        resolve();
      }),
    );
    const openModule = await import("open");
    await openModule.default(upgradeUrl);
  } else {
    err.detail(`Upgrade at ${upgradeUrl}`);
  }

  return exitWithTelemetry(1);
}
