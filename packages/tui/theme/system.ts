import { contrast, hexColor, inkOn, mix } from "./color";
import { relic } from "./relic";
import type { Theme, ThemeFamily } from "./types";

/** What a terminal says about its colors. A color it does not report is null. */
export interface TerminalPalette {
  /** The 16 ANSI colors. */
  palette: readonly (string | null)[];
  defaultForeground: string | null;
  defaultBackground: string | null;
}

/** How the theme is listed. Its looks are for a terminal that does not report its colors. */
export const system: ThemeFamily = {
  id: "system",
  label: "System",
  dark: relic.dark,
  light: relic.light,
};

const RED = 1;
const GREEN = 2;
const YELLOW = 3;
const BLUE = 4;
const MAGENTA = 5;
/** From an ANSI color to its bright variant. */
const BRIGHT = 8;

const READABLE = 4.5;
const VISIBLE = 3;
const FAINT = 1.8;

/** The color, moved toward black or white only as far as it has to be to stand out on every surface. */
function standOut(color: string, surfaces: string[], ink: string, ratio: number): string {
  for (let share = 0; share < 1; share += 0.05) {
    const candidate = mix(color, ink, share);
    if (surfaces.every((surface) => contrast(candidate, surface) >= ratio)) return candidate;
  }
  return ink;
}

/**
 * The terminal's own colors as a theme, or null when it did not report its foreground and
 * background. The page stays the terminal's, so this does not depend on the mode.
 */
export function systemTheme(colors: TerminalPalette | null | undefined): Theme | null {
  const background = hexColor(colors?.defaultBackground);
  const foreground = hexColor(colors?.defaultForeground);
  if (!colors || !background || !foreground) return null;

  const ink = inkOn(background);
  const fallback = ink === "#ffffff" ? relic.dark : relic.light;

  // On a background of middle brightness even black or white is lost on a strong mix.
  const surface = (share: number): string => {
    for (let part = share; part > 0.01; part -= 0.01) {
      const mixed = mix(background, foreground, part);
      if (contrast(ink, mixed) >= READABLE) return mixed;
    }
    return background;
  };
  const panel = surface(0.06);
  const element = surface(0.13);
  const surfaces = [background, panel, element];

  const text = standOut(foreground, surfaces, ink, READABLE);
  const muted = standOut(mix(text, background, 0.3), surfaces, ink, READABLE);
  const dim = standOut(mix(text, background, 0.6), [background], ink, FAINT);

  const ansi = (index: number, spare: string): string => {
    const candidates = [colors.palette[index], colors.palette[index + BRIGHT]]
      .map(hexColor)
      .filter((color) => color !== null);
    const visible = candidates.find((color) =>
      surfaces.every((on) => contrast(color, on) >= VISIBLE),
    );
    return visible ?? standOut(candidates[0] ?? spare, surfaces, ink, VISIBLE);
  };
  const accent = ansi(MAGENTA, fallback.accent);
  const success = ansi(GREEN, fallback.success);
  const warning = ansi(YELLOW, fallback.warning);

  return {
    background: "transparent",
    panel,
    element,
    selection: accent,
    selectionText: inkOn(accent),
    text,
    muted,
    dim,
    accent,
    border: mix(background, foreground, 0.2),
    success,
    warning,
    error: ansi(RED, fallback.error),
    info: ansi(BLUE, fallback.info),
    // OpenTUI blends over a transparent page as if it were black. In the terminal's own background
    // that gives a slightly darker page, where a black shade would turn a light terminal black.
    backdrop: `${background}b3`,
    syntax: {
      key: accent,
      value: text,
      comment: standOut(dim, [background], ink, VISIBLE),
      number: warning,
      keyword: success,
      punctuation: muted,
    },
  };
}
