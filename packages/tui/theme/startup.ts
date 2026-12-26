import type { CliRenderer } from "@opentui/core";
import type { ThemePreferences } from "./preferences";
import { SYSTEM_THEME_ID } from "./registry";
import { systemTheme, type TerminalPalette } from "./system";
import type { ThemeMode } from "./types";

/** How long the first frame waits for a terminal to say what it looks like. */
const ANSWER_TIMEOUT_MS = 200;
/** How long a terminal nearby gets for its palette. It has to fit in the timeout above. */
const QUICK_PALETTE_MS = 100;

type PaletteSource = Pick<CliRenderer, "getPalette" | "clearPaletteCache">;
type Terminal = PaletteSource & Pick<CliRenderer, "waitForThemeMode">;

/**
 * The terminal's own colors. OpenTUI also asks for colors that few terminals have, such as the one
 * of a Tektronix screen, and waits for them until its timeout. So the first try is short, and only
 * a terminal that did not say enough by then, such as one far away, gets a long one.
 */
export async function readTerminalPalette(terminal: PaletteSource): Promise<TerminalPalette> {
  const quick = await terminal.getPalette({ timeout: QUICK_PALETTE_MS });
  if (systemTheme(quick)) return quick;
  terminal.clearPaletteCache();
  return terminal.getPalette();
}

export interface TerminalLook {
  mode: ThemeMode;
  palette: TerminalPalette | null;
}

/**
 * Asks the terminal for what the first frame needs, and for nothing else. Both questions share one
 * timeout. `ThemeRoot` picks up an answer that comes later.
 */
export async function readTerminalLook(
  terminal: Terminal,
  preferences: ThemePreferences,
  timeoutMs = ANSWER_TIMEOUT_MS,
): Promise<TerminalLook> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const answer = <T>(question: Promise<T>) => Promise.race([question.catch(() => null), timeout]);

  const [mode, palette] = await Promise.all([
    preferences.mode === "auto" ? answer(terminal.waitForThemeMode(timeoutMs)) : preferences.mode,
    preferences.theme === SYSTEM_THEME_ID ? answer(readTerminalPalette(terminal)) : null,
  ]);
  clearTimeout(timer);
  return { mode: mode ?? "dark", palette };
}
