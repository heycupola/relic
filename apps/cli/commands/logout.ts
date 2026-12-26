import {
  clearCachedUserKeys,
  clearPassword,
  clearSession,
  getConfigDir,
  getUserKeyCacheDb,
  validateSession,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import pc from "picocolors";
import { getApi } from "../lib/api";
import { clearUserReceipts } from "../lib/push/receipts";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";

const log = createLogger("cli");

export default async function logout(options: { clearReceipts?: boolean } = {}) {
  const spinner = ora("Checking session...").start();

  try {
    const session = await validateSession();

    if (!session.isValid) {
      spinner.warn(pc.yellow("Not logged in"));
      if (options.clearReceipts) {
        console.error("Cannot clear receipts without verifying your account.");
        process.exitCode = 1;
      }
      return;
    }

    if (options.clearReceipts) {
      spinner.text = "Clearing your local deployment receipts...";
      try {
        const user = await getApi().getCurrentUser();
        clearUserReceipts(getConfigDir(), user.id);
      } catch {
        // A missing network or a read-only disk must not prevent signing out.
        spinner.warn(pc.yellow("Could not clear your deployment receipts. Continuing logout."));
        process.exitCode = 1;
      }
    }

    spinner.text = "Logging out...";
    const userKeyDb = await getUserKeyCacheDb();
    clearCachedUserKeys(userKeyDb);
    await clearSession();
    await clearPassword();
    trackEvent("cli_logout", { success: true });
    spinner.succeed(pc.green("Logged out"));
  } catch (err) {
    log.error("Logout failed", err);
    trackEvent("cli_logout", { success: false });
    const message = err instanceof Error ? err.message : "Failed to logout";
    spinner.fail(pc.red(`Error: ${message}`));
    await exitWithTelemetry(1);
  }
}
