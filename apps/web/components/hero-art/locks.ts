import {
  clamp,
  type Draw,
  type Frame,
  glyph,
  HEIGHT,
  noise,
  sample,
  tone,
  WIDTH,
} from "./graphics";

export type LockVariant = "living" | "ascii" | "hybrid" | "hybrid-refined";

const width = WIDTH * 0.62;
const height = width * 1.2;
const left = (WIDTH - width) / 2;
const top = (HEIGHT - height) / 2;
export const slope = 0.38;

export type ArtCell = {
  x: number;
  y: number;
  light: number;
  seed: number;
};

export type ArtBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

// Start halfway through a pass so the first frame also works as a still.
// Both ends of the sweep are outside the silhouette, keeping the reset invisible.
export function refinedSweep(seconds: number, span = WIDTH) {
  const phase = (seconds + 4.5) % 12;
  return phase < 9 ? (phase / 9) * span : null;
}

export function band(
  ctx: CanvasRenderingContext2D,
  x: number,
  radius: number,
  color: string,
  canvasWidth = WIDTH,
  canvasHeight = HEIGHT,
) {
  const dx = radius / (1 + slope * slope);
  const dy = slope * dx;
  const gradient = ctx.createLinearGradient(
    x - dx,
    canvasHeight / 2 - dy,
    x + dx,
    canvasHeight / 2 + dy,
  );
  gradient.addColorStop(0, "transparent");
  gradient.addColorStop(0.5, color);
  gradient.addColorStop(1, "transparent");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
}

export function spotlight(
  ctx: CanvasRenderingContext2D,
  { x, y, strength }: Frame["pointer"],
  radius: number,
) {
  if (strength < 0.01) return;
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, `rgba(255,255,255,${strength})`);
  light.addColorStop(1, "transparent");
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// Sample once. Alpha gives us the silhouette, red distinguishes the pale
// highlights from the purple shadows of the source artwork.
export function characters(
  image: HTMLImageElement,
  columns: number,
  rows: number,
  box: ArtBox = { left, top, width, height },
) {
  const pixels = sample(image, columns, rows);
  const cells: ArtCell[] = [];
  for (let i = 0; i < columns * rows; i++) {
    const alpha = pixels[i * 4 + 3]! / 255;
    if (alpha < 0.035) continue;
    cells.push({
      x: box.left + (((i % columns) + 0.5) * box.width) / columns,
      y: box.top + ((Math.floor(i / columns) + 0.5) * box.height) / rows,
      light: Math.sqrt(alpha) * (0.5 + pixels[i * 4]! / 400),
      seed: noise(i),
    });
  }
  return cells;
}

export function lockScene(image: HTMLImageElement, variant: LockVariant): Draw {
  const refined = variant === "hybrid-refined";
  const radius = refined ? 48 : 90;
  const reach = refined ? 50 : 88;
  const cells = variant === "living" ? [] : characters(image, refined ? 66 : 54, refined ? 52 : 42);
  let resting = false;

  return (ctx, { time, font, pointer }) => {
    const center = refined ? refinedSweep(time) : WIDTH / 2 + 126 * Math.sin(time * 0.62);
    const still = center === null && pointer.strength < 0.01;
    if (resting && still) return;
    resting = still;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    if (variant !== "ascii") {
      ctx.drawImage(image, left, top, width, height);
      if (still) return;
      ctx.save();
      ctx.globalCompositeOperation = "source-atop";
      if (refined) {
        if (center !== null) band(ctx, center - 22, 60, "#ede7ff60");
      } else {
        const light = WIDTH / 2 + 223 * Math.sin(time * 0.58 - 0.6);
        band(ctx, light + (pointer.x - light) * pointer.strength, 72, "#eee8ffad");
      }
      ctx.globalAlpha = 0.52;
      spotlight(ctx, pointer, reach * 1.35);
      if (variant !== "living") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.globalAlpha = refined ? 0.92 : 1;
        if (center !== null) band(ctx, center, radius, "white");
        spotlight(ctx, pointer, reach);
      }
      ctx.restore();
    }

    ctx.font = refined ? `500 7.5px ${font}` : `600 9px ${font}`;
    for (const { x, y, light, seed } of cells) {
      const wave =
        center === null ? 0 : clamp(1 - Math.abs(x + slope * (y - HEIGHT / 2) - center) / radius);
      const proximity =
        pointer.strength * clamp(1 - Math.hypot(x - pointer.x, y - pointer.y) / reach);
      const opacity = variant === "ascii" ? 1 : Math.max(wave, proximity);
      if (opacity < 0.02) continue;

      const drift = proximity ** 2 * (refined ? 13 : variant === "ascii" ? 65 : 24);
      const angle = seed * 2 * Math.PI + time * 0.8;
      ctx.globalAlpha = opacity;
      ctx.fillStyle = tone(light + wave * 0.12 + proximity * 0.42);
      ctx.fillText(
        glyph(seed, refined ? time * 0.55 : time),
        x + Math.cos(angle) * drift,
        y + Math.sin(angle) * drift,
      );
    }
  };
}
