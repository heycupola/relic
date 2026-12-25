import { getTelemetryPreference, saveTelemetryPreference } from "@repo/logger";
import * as ui from "../lib/ui";

const WHAT_IS_SENT = [
  "Relic collects anonymous usage data to improve the product.",
  "No secrets, secret names, project names or IDs, or account details are collected.",
  "The time from `relic login` to your first successful `relic run` is sent once when telemetry is enabled.",
  "Error reports include the error message and stack trace. CLI stack traces are reduced to file names; TUI stack traces may include local file paths.",
].join(" ");

export async function telemetryStatus() {
  // No saved choice means the default, which is on.
  const enabled = getTelemetryPreference() !== false;

  ui.out.note(`Telemetry is ${enabled ? "on" : "off"}`);
  ui.out.detail(WHAT_IS_SENT);
  ui.out.detail(
    enabled
      ? "Turn it off with `relic telemetry disable`"
      : "Turn it on with `relic telemetry enable`",
  );
}

export async function telemetryEnable() {
  saveTelemetryPreference(true);
  ui.out.ok("Telemetry is on");
}

export async function telemetryDisable() {
  saveTelemetryPreference(false);
  ui.out.ok("Telemetry is off");
}
