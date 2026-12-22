import { clamp, type Draw, glyph, tone, WIDTH } from "./graphics";
import { band, characters, refinedSweep, slope, spotlight } from "./locks";

// Square viewBox for the book, layers, and keycap drawings. Motion distances
// stay proportional to the homepage lock canvas so the sweep reads the same.
export const CONTENT_SIZE = 320;
const scale = CONTENT_SIZE / WIDTH;
const radius = 48 * scale;
const reach = 50 * scale;
const glyphSize = 7.5 * scale;
const driftAmount = 13 * scale;
const highlightOffset = 22 * scale;
const highlightRadius = 60 * scale;

export function contentScene(image: HTMLImageElement): Draw {
  const cells = characters(image, 66, 66, {
    left: 0,
    top: 0,
    width: CONTENT_SIZE,
    height: CONTENT_SIZE,
  });
  let resting = false;

  return (ctx, { time, font, pointer }) => {
    const center = refinedSweep(time, CONTENT_SIZE);
    const still = center === null && pointer.strength < 0.01;
    if (resting && still) return;
    resting = still;
    ctx.clearRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
    ctx.drawImage(image, 0, 0, CONTENT_SIZE, CONTENT_SIZE);
    if (still) return;

    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    if (center !== null) {
      band(ctx, center - highlightOffset, highlightRadius, "#ede7ff60", CONTENT_SIZE, CONTENT_SIZE);
    }
    ctx.globalAlpha = 0.52;
    spotlight(ctx, pointer, reach * 1.35);
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = 0.92;
    if (center !== null) band(ctx, center, radius, "white", CONTENT_SIZE, CONTENT_SIZE);
    spotlight(ctx, pointer, reach);
    ctx.restore();

    ctx.font = `500 ${glyphSize}px ${font}`;
    for (const { x, y, light, seed } of cells) {
      const wave =
        center === null
          ? 0
          : clamp(1 - Math.abs(x + slope * (y - CONTENT_SIZE / 2) - center) / radius);
      const proximity =
        pointer.strength * clamp(1 - Math.hypot(x - pointer.x, y - pointer.y) / reach);
      const opacity = Math.max(wave, proximity);
      if (opacity < 0.02) continue;

      const drift = proximity ** 2 * driftAmount;
      const angle = seed * 2 * Math.PI + time * 0.8;
      ctx.globalAlpha = opacity;
      ctx.fillStyle = tone(light + wave * 0.12 + proximity * 0.42);
      ctx.fillText(
        glyph(seed, time * 0.55),
        x + Math.cos(angle) * drift,
        y + Math.sin(angle) * drift,
      );
    }
  };
}
