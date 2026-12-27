import { getTelemetryPreference, saveTelemetryPreference } from "@repo/logger";
import { printJson, printJsonError } from "../lib/json";
import * as ui from "../lib/ui";

const WHAT_IS_SENT = [
  "Relic collects anonymous usage data to improve the product.",
  "No secrets, secret names, project names or IDs, or account details are collected.",
  "The time from `relic login` to your first successful `relic run` is sent once when telemetry is enabled.",
  "Error reports include the error message and stack trace. CLI stack traces are reduced to file names; TUI stack traces may include local file paths.",
].join(" ");

export interface TelemetryOptions {
  json?: boolean;
}

export function isTelemetryStatusJson(argv: string[]): boolean {
  return argv[0] === "telemetry" && argv[1] === "status" && argv.includes("--json");
}

/** `telemetry enable` and `telemetry disable` save the choice themselves. */
export function isTelemetryChoice(argv: string[]): boolean {
  return argv[0] === "telemetry" && (argv[1] === "enable" || argv[1] === "disable");
}

export async function telemetryStatus(options: TelemetryOptions = {}) {
  // Without a saved choice nobody has seen the notice yet, and nothing is sent.
  const enabled = getTelemetryPreference() === true;
  if (options.json) {
    printJson({ enabled });
    return;
  }

  ui.out.note(`Telemetry is ${enabled ? "on" : "off"}`);
  ui.out.detail(WHAT_IS_SENT);
  ui.out.detail(
    enabled
      ? "Turn it off with `relic telemetry disable`"
      : "Turn it on with `relic telemetry enable`",
  );
}

function setTelemetry(enabled: boolean, options: TelemetryOptions) {
  saveTelemetryPreference(enabled);
  // Saving is best-effort, so read the choice back before saying that it holds.
  if (getTelemetryPreference() !== enabled) {
    const message = "Couldn't save the telemetry setting.";
    if (options.json) printJsonError("failed", message);
    else ui.err.fail(message);
    process.exitCode = 1;
    return;
  }
  if (options.json) printJson({ enabled });
  else ui.out.ok(`Telemetry is ${enabled ? "on" : "off"}`);
}

export async function telemetryEnable(options: TelemetryOptions = {}) {
  setTelemetry(true, options);
}

export async function telemetryDisable(options: TelemetryOptions = {}) {
  setTelemetry(false, options);
}
