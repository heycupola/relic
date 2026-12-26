/** Arithmetic on `#rrggbb` colors. The CLI loads it too, so it does not use OpenTUI. */
export const BLACK = "#000000";
export const WHITE = "#ffffff";

function channels(color: string): [number, number, number] {
  const value = Number.parseInt(color.slice(1, 7), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** A color as `#rrggbb`, or null when it is not a full hex color. */
export function hexColor(color: string | null | undefined): string | null {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
}

/** `share` of `over` in `base`: 0 is `base`, 1 is `over`. */
export function mix(base: string, over: string, share: number): string {
  const top = channels(over);
  const mixed = channels(base).map((channel, index) =>
    Math.round(channel + (top[index]! - channel) * share),
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color: string): number {
  const [r, g, b] = channels(color).map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two colors, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Black or white, whichever is easier to read on `surface`. One of them always reaches 4.5:1. */
export function inkOn(surface: string): string {
  return contrast(WHITE, surface) >= contrast(BLACK, surface) ? WHITE : BLACK;
}
