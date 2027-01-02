import {
  clearCachedUserKeys,
  clearPassword,
  clearPrivateKey,
  clearSession,
  getConfigDir,
  getUserKeyCacheDb,
  validateSession,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { getApi } from "../lib/api";
import { toFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import { clearUserReceipts } from "../lib/push/receipts";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

export interface LogoutOptions {
  clearReceipts?: boolean;
  json?: boolean;
}

export interface LogoutDeps {
  hasSession(): Promise<boolean>;
  clearReceipts(): Promise<void>;
  /** Removes the session, the cached keys, and the stored password and private key. */
  clearCredentials(): Promise<void>;
  exit(code: number): Promise<never>;
}

const defaultDeps: LogoutDeps = {
  hasSession: async () => (await validateSession()).isValid,
  async clearReceipts() {
    const user = await getApi().getCurrentUser();
    clearUserReceipts(getConfigDir(), user.id);
  },
  async clearCredentials() {
    const userKeyDb = await getUserKeyCacheDb();
    clearCachedUserKeys(userKeyDb);
    await clearPrivateKey();
    await clearSession();
    await clearPassword();
  },
  exit: exitWithTelemetry,
};

export default async function logout(
  options: LogoutOptions = {},
  deps: LogoutDeps = defaultDeps,
): Promise<void> {
  const spinner = options.json ? null : ora("Checking session...").start();
  const printStatus = (status: "logged_out" | "not_logged_in", receiptsCleared: boolean) => {
    if (options.json) printJson({ status, ...(options.clearReceipts ? { receiptsCleared } : {}) });
  };

  try {
    if (!(await deps.hasSession())) {
      // A session that ran out leaves the password and the private key of the account behind.
      await deps.clearCredentials();
      spinner?.warn("Not logged in");
      if (options.clearReceipts) {
        if (!options.json) {
          ui.err.detail(
            "Receipts were not cleared. Log in first, then run `relic logout --clear-receipts`.",
          );
        }
        process.exitCode = 1;
      }
      printStatus("not_logged_in", false);
      return;
    }

    let receiptsCleared = false;
    if (options.clearReceipts) {
      if (spinner) spinner.text = "Clearing your local deployment receipts...";
      try {
        await deps.clearReceipts();
        receiptsCleared = true;
      } catch {
        // A missing network or a read-only disk must not prevent signing out.
        spinner?.warn("Could not clear your deployment receipts. Logging out anyway.");
        process.exitCode = 1;
      }
    }

    if (spinner) spinner.text = "Logging out...";
    await deps.clearCredentials();
    trackEvent("cli_logout", { success: true });
    spinner?.succeed("Logged out");
    printStatus("logged_out", receiptsCleared);
  } catch (err) {
    log.error("Logout failed", err);
    trackEvent("cli_logout", { success: false });
    if (options.json) {
      printJsonError(toFailure(err, "Failed to logout"));
    } else {
      spinner?.fail(err instanceof Error ? err.message : "Failed to logout");
    }
    await deps.exit(1);
  }
}
