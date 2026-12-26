/** The chosen theme, in `tui.json`. The CLI loads this module, so it does not use OpenTUI or React. */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getConfigDir } from "@repo/auth";
import { DEFAULT_THEME_ID, findTheme } from "./registry";
import type { ThemeMode } from "./types";

/** `auto` follows the terminal. */
export type ModePreference = "auto" | ThemeMode;

export const MODE_PREFERENCES: readonly ModePreference[] = ["auto", "dark", "light"];

export interface ThemePreferences {
  theme: string;
  mode: ModePreference;
}

const FILE_NAME = "tui.json";

/** What the file says. Anything it does not say, or that Relic does not know, is the default. */
export function readThemePreferences(directory = getConfigDir()): ThemePreferences {
  let saved: Partial<Record<keyof ThemePreferences, unknown>> | null = null;
  try {
    saved = JSON.parse(readFileSync(join(directory, FILE_NAME), "utf-8"));
  } catch {
    // No file yet, or one that cannot be read.
  }
  const theme = saved?.theme;
  return {
    theme: typeof theme === "string" && findTheme(theme) ? theme : DEFAULT_THEME_ID,
    mode: MODE_PREFERENCES.find((mode) => mode === saved?.mode) ?? "auto",
  };
}

/** Changes what is given and keeps the rest. Throws when the file cannot be written. */
export function saveThemePreferences(
  change: Partial<ThemePreferences>,
  directory = getConfigDir(),
): ThemePreferences {
  const next = { ...readThemePreferences(directory), ...change };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // A rename replaces the file in one step, so a reader never sees half of it.
  const temporary = join(directory, `${FILE_NAME}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, join(directory, FILE_NAME));
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return next;
}
