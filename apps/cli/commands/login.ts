import {
  AuthNetworkError,
  clearPrivateKey,
  type DeviceAuthCallbacks,
  type DeviceAuthResult,
  DeviceAuthService,
  type DeviceAuthStatus,
  type DeviceCodeResponse,
  deviceAuth,
  fetchJwtToken,
  getStoredPrivateKey,
  PublicApi,
  type SessionValidation,
  SITE_URL,
  validateSession,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import pc from "picocolors";
import { convexFetch, getApi } from "../lib/api";
import { convexErrorData } from "../lib/cli";
import { type Failure, toFailure } from "../lib/failure";
import { pickJsonErrorDetails } from "../lib/json";
import ora from "../lib/spinner";
import { exitWithTelemetry, recordLoginForOnboarding } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { offerUnlock } from "./unlock";

const log = createLogger("cli");

const DENIED_MESSAGE = "Authorization denied";
const EXPIRED_MESSAGE = "The code expired. Run `relic login` again.";

export interface LoginOptions {
  json?: boolean;
}

export interface LoginDeps {
  /** The session on this device, as its file and the clock tell. The server is not asked. */
  validateSession(): Promise<SessionValidation>;
  /** Asks the server about a session. Throws an `AuthNetworkError` when it gives no answer. */
  isSessionAccepted(sessionToken: string): Promise<boolean>;
  /** Signs in through the browser and stores the session once the server has approved it. */
  startAuth(callbacks: DeviceAuthCallbacks): Promise<DeviceAuthResult>;
  /** The same, but opens no browser, and an unreachable server is a `NetworkError`. */
  startAuthWithoutBrowser(callbacks: DeviceAuthCallbacks): Promise<DeviceAuthResult>;
  /** Drops a private key on this device that is not one of the account that just signed in. */
  dropOtherKey(): Promise<void>;
  /** Asks how to unlock a device that can't open the account yet. */
  offerUnlock(): Promise<void>;
  exit(code: number): Promise<never>;
}

const defaultDeps: LoginDeps = {
  validateSession,
  async isSessionAccepted(sessionToken) {
    try {
      await fetchJwtToken(sessionToken);
      return true;
    } catch (err) {
      if (err instanceof AuthNetworkError) throw err;
      return false;
    }
  },
  startAuth: (callbacks) => deviceAuth.startAuth(callbacks),
  startAuthWithoutBrowser: (callbacks) =>
    new DeviceAuthService({
      openUrl: async () => {},
      api: new PublicApi({ fetch: convexFetch as typeof globalThis.fetch }),
    }).startAuth(callbacks),
  async dropOtherKey() {
    const { publicKey } = await getApi().getFullUser();
    // An account without keys has no use for a saved key either.
    if (!publicKey || !(await getStoredPrivateKey(publicKey))) await clearPrivateKey();
  },
  offerUnlock: () => offerUnlock(),
  exit: exitWithTelemetry,
};

/** The key would not open the other account, so a server out of reach is no reason to fail. */
async function dropOtherKey(deps: LoginDeps): Promise<void> {
  await deps.dropOtherKey().catch((err: unknown) => log.warn("Saved key not checked", err));
}

function formatCode(code: string): string {
  if (code.includes("-")) return code;
  if (code.length === 8) return `${code.slice(0, 4)}-${code.slice(4)}`;
  return code;
}

function normalizeVerificationUri(uri: string): string {
  try {
    const current = new URL(uri);
    const expected = new URL(SITE_URL);
    const isLocalhost = current.hostname === "localhost" || current.hostname === "127.0.0.1";

    if (isLocalhost && current.host !== expected.host) {
      current.protocol = expected.protocol;
      current.host = expected.host;
      return current.toString();
    }
  } catch {
    // Ignore invalid URLs and fall back to the server-provided value.
  }

  return uri;
}

/** One document per line, because this command prints two of them while it runs. */
function printJsonLine(value: unknown): void {
  console.log(JSON.stringify(value));
}

function toLoginFailure(
  err: unknown,
  status: DeviceAuthStatus | "starting",
  codeExpiresAt: number,
): Failure {
  if (status === "denied") return { code: "login_denied", message: DENIED_MESSAGE };
  // The server deletes codes that are too old, and then no longer knows them.
  const isForgotten = convexErrorData(err)?.code === "DEVICE_CODE_NOT_FOUND";
  if (status === "expired" || (isForgotten && Date.now() >= codeExpiresAt)) {
    return { code: "login_expired", message: EXPIRED_MESSAGE };
  }
  if (err instanceof SyntaxError) {
    return {
      code: "network",
      message: "Couldn't reach Relic (the server's answer could not be read).",
    };
  }

  const failure = toFailure(err);
  const isReadable = convexErrorData(err) !== null || (err instanceof Error && "syscall" in err);
  if (failure.code !== "failed" || isReadable) return failure;
  // The text of any other error can hold a whole answer of the server, or what was sent to it.
  return { code: "failed", message: "Couldn't log in." };
}

async function loginJson(deps: LoginDeps): Promise<void> {
  let status: DeviceAuthStatus | "starting" = "starting";
  let codeExpiresAt = Number.POSITIVE_INFINITY;

  try {
    const { session } = await deps.validateSession();
    if (session?.sessionToken && (await deps.isSessionAccepted(session.sessionToken))) {
      printJsonLine({ status: "logged_in" });
      return;
    }

    trackEvent("cli_login_started");
    const result = await deps.startAuthWithoutBrowser({
      onCodeReceived: (code) => {
        codeExpiresAt = Date.now() + code.expires_in * 1000;
        printJsonLine({
          status: "pending",
          userCode: formatCode(code.user_code),
          verificationUri: normalizeVerificationUri(code.verification_uri),
          verificationUriComplete: normalizeVerificationUri(code.verification_uri_complete),
          expiresAt: new Date(codeExpiresAt).toISOString(),
        });
      },
      onStatusChange: (newStatus) => {
        status = newStatus;
      },
    });
    if (!result.success) throw result.error;

    recordLoginForOnboarding();
    trackEvent("cli_login_completed", { success: true });
    await dropOtherKey(deps);
    printJsonLine({ status: "logged_in" });
  } catch (err) {
    trackEvent("cli_login_completed", { success: false, reason: status });
    const failure = toLoginFailure(err, status, codeExpiresAt);
    printJsonLine({
      error: { code: failure.code, message: failure.message, ...pickJsonErrorDetails(failure) },
    });
    await deps.exit(1);
  }
}

export default async function login(
  options: LoginOptions = {},
  deps: LoginDeps = defaultDeps,
): Promise<void> {
  if (options.json) return loginJson(deps);

  const spinner = ora("Connecting to server...").start();

  try {
    // Check if already logged in
    const sessionValidation = await deps.validateSession();
    if (sessionValidation.isValid && !sessionValidation.isExpired) {
      spinner.succeed("Already logged in");
      return;
    }

    trackEvent("cli_login_started");

    let userCode: string | null = null;
    let verificationUri: string | null = null;
    let currentStatus: DeviceAuthStatus | "starting" | "approved" = "starting";

    const result = await deps.startAuth({
      onCodeReceived: (code: DeviceCodeResponse) => {
        userCode = code.user_code;
        verificationUri = normalizeVerificationUri(code.verification_uri_complete);

        spinner.stop();
        // The person compares the code with the one in the browser, so it is the one bold thing.
        ui.out.kv([
          ["Code", pc.bold(formatCode(userCode))],
          ["URL", verificationUri],
        ]);
        spinner.start("Waiting for approval in the browser...");
      },
      onStatusChange: (newStatus: DeviceAuthStatus) => {
        currentStatus = newStatus;
      },
      onSuccess: () => {
        currentStatus = "approved";
      },
    });

    if (result.success) {
      recordLoginForOnboarding();
      trackEvent("cli_login_completed", { success: true });
      await dropOtherKey(deps);
      spinner.succeed("Logged in");
      await deps.offerUnlock();
    } else if (result.error) {
      trackEvent("cli_login_completed", { success: false, reason: currentStatus });
      if ((currentStatus as string) === "denied") {
        spinner.fail(DENIED_MESSAGE);
      } else if ((currentStatus as string) === "expired") {
        spinner.fail(EXPIRED_MESSAGE);
      } else {
        spinner.fail(result.error.message);
      }
      await deps.exit(1);
    }
  } catch (err) {
    log.error("Login failed", err);
    trackEvent("cli_login_completed", { success: false });
    spinner.fail(err instanceof Error ? err.message : String(err));
    await deps.exit(1);
  }
}
