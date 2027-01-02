import { AuthenticationError, canUnlock, hasPassword } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { type FullUser, getApi, getPlanLabel } from "../lib/api";
import {
  getErrorMessage,
  hasActiveSession,
  isAuthError,
  NOT_LOGGED_IN_MESSAGE,
  printNotLoggedIn,
} from "../lib/cli";
import { toFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export interface WhoamiOptions {
  json?: boolean;
}

export interface WhoamiDeps {
  hasSession(): Promise<boolean>;
  getFullUser(): Promise<FullUser>;
  hasPassword(): Promise<boolean>;
  /** Whether this device has the password or the private key of these keys. */
  canUnlock(publicKey?: string): Promise<boolean>;
  exit(code: number): Promise<never>;
}

const defaultDeps: WhoamiDeps = {
  hasSession: hasActiveSession,
  getFullUser: () => getApi().getFullUser(),
  hasPassword,
  canUnlock,
  exit: exitWithTelemetry,
};

export default async function whoami(
  options: WhoamiOptions = {},
  deps: WhoamiDeps = defaultDeps,
): Promise<void> {
  const spinner = options.json ? null : ora("Fetching user info...").start();

  try {
    if (!(await deps.hasSession())) throw new AuthenticationError(NOT_LOGGED_IN_MESSAGE);

    const user = await deps.getFullUser();

    trackEvent("cli_command_executed", { command: "whoami" });
    if (options.json) {
      const hasKeys = !!(user.publicKey && user.encryptedPrivateKey && user.salt);
      printJson({
        id: user.id,
        name: user.name,
        email: user.email,
        plan: getPlanLabel(user),
        hasPro: user.hasPro,
        canWrite: user.canWrite ?? true,
        hasKeys,
        hasStoredPassword: await deps.hasPassword(),
        canUnlock: hasKeys && (await deps.canUnlock(user.publicKey)),
      });
      return;
    }
    spinner?.stop();
    ui.out.kv([
      ["Name", user.name],
      ["Email", user.email],
      ["Plan", getPlanLabel(user)],
    ]);
  } catch (err) {
    if (options.json) {
      printJsonError(toFailure(err, "Failed to fetch user"));
    } else if (isAuthError(err)) {
      spinner?.stop();
      printNotLoggedIn();
    } else {
      spinner?.fail(getErrorMessage(err, "Failed to fetch user"));
    }
    await deps.exit(1);
  }
}
