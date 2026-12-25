import { trackEvent } from "@repo/logger";
import { getApi, getPlanLabel } from "../lib/api";
import { getErrorMessage, hasActiveSession, isAuthError, printNotLoggedIn } from "../lib/cli";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export default async function whoami() {
  const spinner = ora("Fetching user info...").start();

  try {
    if (!(await hasActiveSession())) {
      spinner.stop();
      printNotLoggedIn();
      await exitWithTelemetry(1);
    }

    const user = await getApi().getCurrentUser();

    trackEvent("cli_command_executed", { command: "whoami" });
    spinner.stop();
    ui.out.kv([
      ["Name", user.name],
      ["Email", user.email],
      ["Plan", getPlanLabel(user)],
    ]);
  } catch (err) {
    if (isAuthError(err)) {
      spinner.stop();
      printNotLoggedIn();
    } else {
      spinner.fail(getErrorMessage(err, "Failed to fetch user"));
    }
    await exitWithTelemetry(1);
  }
}
