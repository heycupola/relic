import { isatty } from "node:tty";
import * as p from "@clack/prompts";
import {
  type AccountWithKeys,
  approveDevice,
  confirmPresence,
  DeviceLinkError,
  findPendingDevice,
  openWithThisDevice,
  type PendingDevice,
  type Presence,
  RecoveryError,
  requireKeys,
  unlockPrivateKey,
} from "@repo/auth";
import { deviceLinkCode } from "@repo/crypto/unlock";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE } from "../lib/cli";
import {
  assertDesktopAllowed,
  type DesktopFlags,
  guardedMode,
  isCi,
  needsTerminalMessage,
  readTicket,
  requestDesktopConsent,
} from "../lib/desktop-consent";
import { printJson, printJsonError } from "../lib/json";
import { formatRemaining } from "../lib/preview";
import { defaultRecoveryDeps, requireOwnSession, requirePresence } from "../lib/recovery";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import {
  createUnlockBackend,
  toDeviceFailure,
  type UnlockBackend,
  UnlockCancelledError,
  UnlockCommandError,
} from "../lib/unlock";

const APPROVE_WHAT = "Unlocking another device";
const MAX_ATTEMPTS = 3;

export interface DeviceDeps {
  backend(): UnlockBackend;
  requireSession(): Promise<void>;
  /** The private key from what is saved here, or null. Never asks. */
  openWithThisDevice(account: AccountWithKeys): Promise<CryptoKey | null>;
  /** The same, but asks for the master password where there is no keychain. */
  unlockPrivateKey(account: AccountWithKeys): Promise<CryptoKey | null>;
  isInteractive(): boolean;
  /** Null when the person cancelled. */
  askCode(): Promise<string | null>;
  confirm(message: string): Promise<boolean>;
  /** Has the system ask for the login password, where it can. */
  confirmPresence(): Presence;
  assertDesktopAllowed(): void;
  readTicket(): Promise<string>;
  requestConsent: typeof requestDesktopConsent;
  now(): number;
  exit(code: number): Promise<never>;
}

export const defaultDeviceDeps: DeviceDeps = {
  backend: createUnlockBackend,
  requireSession: () => requireOwnSession(defaultRecoveryDeps),
  openWithThisDevice: (account) => openWithThisDevice(account),
  unlockPrivateKey,
  isInteractive: () => isatty(0) && isatty(1) && !isCi(),
  async askCode() {
    const code = await p.text({
      message: "Code on the other device",
      placeholder: "XXXX-XXXX-XXXX",
      validate: (value) => (value?.trim() ? undefined : "Required"),
    });
    return p.isCancel(code) ? null : code;
  },
  confirm: async (message) => (await p.confirm({ message, initialValue: false })) === true,
  confirmPresence: () => confirmPresence(),
  assertDesktopAllowed: () => assertDesktopAllowed(),
  readTicket: () => readTicket(),
  requestConsent: requestDesktopConsent,
  now: () => Date.now(),
  exit: exitWithTelemetry,
};

async function fail(err: unknown, json: boolean | undefined, deps: DeviceDeps): Promise<never> {
  const failure =
    err instanceof RecoveryError && err.code === "no_keys"
      ? { code: "no_keys" as const, message: NO_KEYS_MESSAGE }
      : toDeviceFailure(err);
  if (json) printJsonError(failure);
  else ui.err[err instanceof UnlockCancelledError ? "note" : "fail"](failure.message);
  return deps.exit(1);
}

export interface DeviceListOptions {
  json?: boolean;
}

export async function deviceList(
  options: DeviceListOptions,
  deps: DeviceDeps = defaultDeviceDeps,
): Promise<void> {
  const spinner = options.json ? null : ora("Loading devices...").start();
  try {
    await deps.requireSession();
    const devices = await deps.backend().listPending();
    spinner?.stop();
    trackEvent("cli_command_executed", { command: "device", action: "list" });
    if (options.json) {
      printJson({
        devices: devices.map(({ id, deviceName, createdAt, expiresAt }) => ({
          id,
          name: deviceName,
          createdAt,
          expiresAt,
        })),
      });
      return;
    }
    if (devices.length === 0) {
      ui.out.note("No device is waiting to be unlocked");
      return;
    }
    ui.out.table(
      [{ header: "Device" }, { header: "Expires in" }, { header: "ID" }],
      devices.map((device) => [
        ui.toTerminalText(device.deviceName),
        formatRemaining(device.expiresAt, deps.now()),
        device.id,
      ]),
    );
    ui.out.blank();
    ui.out.hint("Run `relic device approve` and enter the code that the device shows.");
  } catch (err) {
    spinner?.stop();
    await fail(err, options.json, deps);
  }
}

/** What a person agrees to. The app shows it and signs exactly this text. */
export async function toDeviceApproveAction(account: AccountWithKeys, device: PendingDevice) {
  return {
    kind: "device-approve",
    accountId: account.id,
    email: account.email ?? "",
    requestId: device.id,
    deviceName: device.deviceName,
    code: await deviceLinkCode(device.publicKey, account.publicKey),
  };
}

export function renderDeviceReview(
  action: Awaited<ReturnType<typeof toDeviceApproveAction>>,
  to: ui.Printer = ui.out,
): void {
  to.kv([
    ["Device", ui.toTerminalText(action.deviceName)],
    ["Code", action.code],
    ["Account", ui.toTerminalText(action.email)],
  ]);
  to.blank();
  to.hint("The device can then open every secret of this account.");
  to.hint("Approve it only if the code is on a screen of yours.");
  to.blank();
}

/** Asks until the code fits. The list is read each time: the device may have asked just now. */
async function askForDevice(
  backend: UnlockBackend,
  accountPublicKey: string,
  deps: DeviceDeps,
): Promise<{ device: PendingDevice; code: string }> {
  // Nobody has to look for a code when no device waits.
  if ((await backend.listPending()).length === 0) await findPendingDevice([], "", accountPublicKey);
  for (let attempt = 1; ; attempt++) {
    const code = await deps.askCode();
    if (code === null) throw new UnlockCancelledError("Cancelled. Nothing was approved.");
    try {
      return {
        device: await findPendingDevice(await backend.listPending(), code, accountPublicKey),
        code,
      };
    } catch (err) {
      const canRetry = err instanceof DeviceLinkError && err.code === "device_code_mismatch";
      if (!canRetry || attempt === MAX_ATTEMPTS) throw err;
      ui.err.warn(err.message);
    }
  }
}

export type DeviceApproveOptions = DesktopFlags;

export async function deviceApprove(
  typedCode: string | undefined,
  options: DeviceApproveOptions,
  deps: DeviceDeps = defaultDeviceDeps,
): Promise<void> {
  try {
    const mode = guardedMode(options, APPROVE_WHAT);
    if (mode === "terminal" && !deps.isInteractive()) {
      throw new UnlockCommandError(needsTerminalMessage(APPROVE_WHAT), "approval_required");
    }
    if (mode !== "terminal" && !typedCode) {
      throw new UnlockCommandError(
        `--${mode} needs the code of the device as an argument.`,
        "invalid_option",
      );
    }
    let ticket = "";
    if (mode === "desktop") {
      deps.assertDesktopAllowed();
      ticket = await deps.readTicket();
    }
    await deps.requireSession();

    const backend = deps.backend();
    const account = requireKeys(await backend.getAccount());
    let privateKey = await deps.openWithThisDevice(account);
    const typed = !privateKey;
    if (!privateKey && mode === "terminal") privateKey = await deps.unlockPrivateKey(account);
    if (!privateKey) throw new UnlockCommandError(NO_PASSWORD_MESSAGE, "password_required");

    const { device, code } = typedCode
      ? {
          device: await findPendingDevice(
            await backend.listPending(),
            typedCode,
            account.publicKey,
          ),
          code: typedCode,
        }
      : await askForDevice(backend, account.publicKey, deps);
    const action = await toDeviceApproveAction(account, device);

    if (mode === "review") {
      printJson({ action });
      return;
    }
    if (mode === "desktop") {
      await deps.requestConsent(action, ticket);
    } else {
      renderDeviceReview(action);
      if (!(await deps.confirm("Approve this device?"))) {
        ui.out.note("Cancelled. Nothing was approved.");
        return;
      }
      // A master password that was typed just now is proof enough.
      if (!typed) requirePresence(deps);
    }

    await approveDevice(backend, { account, privateKey, device, code });
    trackEvent("cli_command_executed", { command: "device", action: "approve" });
    if (mode === "desktop") printJson({ status: "approved", name: device.deviceName });
    else ui.out.ok(`${ui.toTerminalText(device.deviceName)} is approved`);
  } catch (err) {
    await fail(err, options.json, deps);
  }
}

export interface DeviceDenyOptions {
  json?: boolean;
}

export async function deviceDeny(
  id: string,
  options: DeviceDenyOptions,
  deps: DeviceDeps = defaultDeviceDeps,
): Promise<void> {
  const spinner = options.json ? null : ora("Denying the request...").start();
  try {
    await deps.requireSession();
    const backend = deps.backend();
    // Looked up first, because the server has no good answer for text that is no ID.
    const device = (await backend.listPending()).find((pending) => pending.id === id);
    if (!device) {
      throw new UnlockCommandError("No waiting device has this ID.", "request_not_found");
    }
    await backend.deny(id);
    trackEvent("cli_command_executed", { command: "device", action: "deny" });
    if (options.json) printJson({ status: "denied" });
    else spinner?.succeed(`Denied ${ui.toTerminalText(device.deviceName)}`);
  } catch (err) {
    spinner?.stop();
    await fail(err, options.json, deps);
  }
}

const DEVICE_HELP = `
A device that is signed in but locked asks with \`relic unlock --device\`, or from the
terminal UI, and shows a code. Once the code fits, approve gives it your private key,
encrypted for that device.

approve needs a person: it asks in a terminal, or in Relic Desktop with --desktop.

Examples:
  $ relic device list
  $ relic device approve
  $ relic device deny <id>`;

export function registerDeviceCommands(program: Command): void {
  const device = program
    .command("device")
    .description("Unlock your other devices from this one")
    .addHelpText("after", DEVICE_HELP);

  device
    .command("list")
    .description("List the devices that wait to be unlocked")
    .option("--json", "Output machine-readable JSON")
    .action((options: DeviceListOptions) => deviceList(options));

  device
    .command("approve")
    .description("Unlock a waiting device with the code that it shows")
    .argument("[code]", "Code on the other device (asked for when left out)")
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Output machine-readable JSON")
    .action((code: string | undefined, options: DeviceApproveOptions) =>
      deviceApprove(code, options),
    );

  device
    .command("deny")
    .description("Refuse a waiting device")
    .argument("<id>", "ID from `relic device list`")
    .option("--json", "Output machine-readable JSON")
    .action((id: string, options: DeviceDenyOptions) => deviceDeny(id, options));
}
