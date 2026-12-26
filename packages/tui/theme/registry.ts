/** Every theme there is. The CLI loads this module, so it does not use OpenTUI or React. */
import { relic } from "./relic";
import { system, systemTheme, type TerminalPalette } from "./system";
import { catppuccin } from "./themes/catppuccin";
import { github } from "./themes/github";
import { gruvbox } from "./themes/gruvbox";
import { nord } from "./themes/nord";
import { rosepine } from "./themes/rosepine";
import { tokyonight } from "./themes/tokyonight";
import type { Theme, ThemeFamily, ThemeMode } from "./types";

export const DEFAULT_THEME_ID = relic.id;
export const SYSTEM_THEME_ID = system.id;

/** In the order they are listed: Relic's own, the terminal's, then the rest by label. */
export const THEMES: readonly ThemeFamily[] = [
  relic,
  system,
  catppuccin,
  github,
  gruvbox,
  nord,
  rosepine,
  tokyonight,
];

/** The themes as a list to pick from. */
export const THEME_OPTIONS: readonly { id: string; label: string }[] = THEMES.map(
  ({ id, label }) => ({ id, label }),
);

export function findTheme(id: string): ThemeFamily | undefined {
  return THEMES.find((theme) => theme.id === id);
}

/** The colors of a theme. An unknown id gives Relic's, and so does `system` without a palette. */
export function resolveTheme(id: string, mode: ThemeMode, palette?: TerminalPalette | null): Theme {
  if (id === SYSTEM_THEME_ID) return systemTheme(palette) ?? system[mode];
  return (findTheme(id) ?? relic)[mode];
}
