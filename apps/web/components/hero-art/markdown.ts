import { clamp, glyph, HEIGHT, noise, sample, tone, WIDTH } from "./graphics";

const duration = 720;
const lines = [
  "# Relic",
  "",
  "## Quick start",
  "",
  "```sh",
  "relic login",
  "relic init",
  "relic run -e development -- echo ok",
  "```",
];

// Sample the displayed frame so the letters originate on the actual artwork.
export function dissolve(ctx: CanvasRenderingContext2D, font: string, navigate: () => void) {
  const pixels = sample(ctx.canvas, 92, 84);
  const origins: { x: number; y: number }[] = [];
  for (let i = 0; i < pixels.length / 4; i++) {
    if (pixels[i * 4 + 3]! > 32) {
      origins.push({ x: (i % 92) * 5, y: Math.floor(i / 92) * 5 });
    }
  }
  if (!origins.length) return;

  const letters = lines.flatMap((line, row) =>
    Array.from(line, (char, column) => {
      const seed = noise(row * 50 + column);
      const start = origins[Math.floor(seed * origins.length)]!;
      return { char, seed, start, x: 54 + column * 10, y: 100 + row * 27 };
    }),
  );

  const still = document.createElement("canvas");
  still.width = ctx.canvas.width;
  still.height = ctx.canvas.height;
  const snapshot = still.getContext("2d");
  if (!snapshot) return;
  snapshot.drawImage(ctx.canvas, 0, 0);

  const start = performance.now();
  let request = 0;
  const tick = (now: number) => {
    const time = clamp((now - start) / duration);
    ctx.save();
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.globalAlpha = clamp(1 - 3.5 * time);
    ctx.drawImage(still, 0, 0, WIDTH, HEIGHT);
    ctx.globalAlpha = clamp(time * 6);
    ctx.font = `500 16px ${font}`;
    for (const letter of letters) {
      const t = clamp(time * 1.5 - letter.seed * 0.28);
      const ease = t * t * (3 - 2 * t);
      const x = letter.start.x + (letter.x - letter.start.x) * ease;
      const y = letter.start.y + (letter.y - letter.start.y) * ease;
      ctx.fillStyle = tone(0.37 + ease * 0.5);
      ctx.fillText(t < 0.68 ? glyph(letter.seed, time * 3) : letter.char, x, y);
    }
    ctx.restore();
    if (time < 1) request = requestAnimationFrame(tick);
  };
  request = requestAnimationFrame(tick);
  // Navigation must still complete if animation frames are throttled.
  const timer = window.setTimeout(navigate, duration);
  return () => {
    cancelAnimationFrame(request);
    window.clearTimeout(timer);
  };
}
