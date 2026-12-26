import { trackEvent } from "@repo/logger";
import {
  MODE_PREFERENCES,
  type ModePreference,
  readThemePreferences,
  saveThemePreferences,
  type ThemePreferences,
} from "@repo/tui/theme/preferences";
import { findTheme, THEME_OPTIONS } from "@repo/tui/theme/registry";
import { type Command, Option } from "commander";
import { getErrorMessage } from "../lib/cli";
import { type JsonFailure, printJsonError } from "../lib/json";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

export interface ThemeOptions {
  mode?: ModePreference;
  json?: boolean;
}

export function buildThemeJson(preferences: ThemePreferences) {
  return { theme: preferences.theme, mode: preferences.mode, themes: THEME_OPTIONS };
}

/** The theme in use, then the ones to choose from. */
export function renderThemes(preferences: ThemePreferences, to: ui.Printer = ui.out): void {
  to.kv([
    ["Theme", preferences.theme],
    ["Mode", preferences.mode],
  ]);
  to.blank();
  to.table(
    [{ header: "ID" }, { header: "NAME" }],
    THEME_OPTIONS.map(({ id, label }) => [id, label]),
  );
  to.blank();
  to.hint("Choose one with `relic theme <id>`");
}

async function fail(failure: JsonFailure, json?: boolean): Promise<never> {
  if (json) printJsonError(failure);
  else ui.err.fail(failure.message);
  return exitWithTelemetry(1);
}

export default async function theme(id: string | undefined, options: ThemeOptions) {
  if (id !== undefined && !findTheme(id)) {
    const ids = THEME_OPTIONS.map((option) => option.id).join(", ");
    return fail(
      { code: "invalid_option", message: `Unknown theme "${id}". Choose one of: ${ids}` },
      options.json,
    );
  }

  const change: Partial<ThemePreferences> = {
    ...(id !== undefined && { theme: id }),
    ...(options.mode && { mode: options.mode }),
  };
  const changes = Object.keys(change).length > 0;

  let preferences: ThemePreferences;
  try {
    preferences = changes ? saveThemePreferences(change) : readThemePreferences();
  } catch (err) {
    return fail(
      { code: "failed", message: getErrorMessage(err, "Failed to save the theme") },
      options.json,
    );
  }
  trackEvent("cli_command_executed", { command: "theme" });

  if (options.json) {
    console.log(JSON.stringify(buildThemeJson(preferences), null, 2));
    return;
  }
  if (!changes) {
    renderThemes(preferences);
    return;
  }
  if (change.theme) ui.out.ok(`Theme is ${findTheme(change.theme)!.label}`);
  if (change.mode) ui.out.ok(`Mode is ${change.mode}`);
}

export function registerThemeCommand(program: Command): void {
  program
    .command("theme")
    .description("Show or choose the theme of the terminal UI")
    .argument("[id]", "Theme to use (omit to list the themes)")
    .addOption(
      new Option("--mode <mode>", "Dark or light look, or auto to follow the terminal").choices([
        ...MODE_PREFERENCES,
      ]),
    )
    .option("--json", "Output machine-readable JSON")
    .action((id: string | undefined, options: ThemeOptions) => theme(id, options));
}
