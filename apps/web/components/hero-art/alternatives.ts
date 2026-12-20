import { clamp, type Draw, glyph, HEIGHT, noise, tone, WIDTH } from "./graphics";

export type Alternative = "monogram" | "flow" | "orb";

export function alternativeScene(variant: Alternative): Draw {
  if (variant === "monogram") return monogramScene();
  if (variant === "orb") return orbScene();
  return secretFlow;
}

// The foreground path of /relic-logo-dark.svg, in its original 512 × 512 viewBox.
function monogramScene(): Draw {
  const shape = new Path2D(
    "M185 384V129.034H236.221V159.03H244.336C248.393 148.342 254.817 140.585 263.607 135.758C272.736 130.586 283.893 128 297.079 128H327V176.097H295.05C278.145 176.097 264.283 180.924 253.464 190.578C242.645 199.887 237.236 214.368 237.236 234.02V384H185Z",
  );
  return (ctx, { time, pointer }) => {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const yaw = 0.55 + 0.14 * Math.sin(time * 0.56) + (pointer.x - 230) * pointer.strength * 0.0017;
    const pitch =
      0.27 + 0.045 * Math.cos(time * 0.7) - (pointer.y - 210) * pointer.strength * 0.001;
    const sx = Math.sin(yaw);
    const cx = Math.cos(yaw);
    const sy = Math.sin(pitch);
    const cy = Math.cos(pitch);
    ctx.translate(WIDTH / 2 + 8, HEIGHT / 2);
    ctx.scale(1.12, 1.12);

    // Stack dotted contours from the back to the front, occluding each layer.
    ctx.lineCap = "round";
    ctx.lineWidth = 1.65;
    ctx.setLineDash([0.01, 3.2]);
    ctx.fillStyle = "#100d19";
    for (let z = -42; z <= 42; z += 3) {
      ctx.save();
      ctx.transform(cx, sx * sy, 0, cy, -z * sx, z * cx * sy);
      ctx.translate(-256, -256);
      ctx.fill(shape);
      ctx.strokeStyle = tone(0.34 + 0.18 * Math.cos(z * 0.064 + time) + 0.25 * Math.abs(z / 42));
      ctx.stroke(shape);
      if (z === 42) {
        ctx.clip(shape);
        for (let y = 129; y < 385; y += 3.2) {
          for (let x = 185; x < 328; x += 3.2) {
            const wave = Math.cos(0.036 * (x + y * 0.7) - time * 1.4);
            const light = clamp(1.08 - (y - 128) / 340 - (x - 185) / 490 + 0.19 * wave);
            const size = 1.25 + light * 1.45;
            ctx.fillStyle = tone(light);
            ctx.fillRect(x, y, size, size);
          }
        }
      }
      ctx.restore();
    }
  };
}

const keys = [
  "DATABASE_URL",
  "REDIS_URL",
  "API_KEY",
  "SESSION_SECRET",
  "SENTRY_DSN",
  "WEBHOOK_KEY",
  "AUTH_TOKEN",
  "SMTP_PASSWORD",
  "SIGNING_KEY",
  "STORAGE_KEY",
];

// Synthetic glyphs only. No environment or account data is read.
const secretFlow: Draw = (ctx, { time, font, pointer }) => {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const step = time / 2.3;
  const cycle = Math.floor(step);
  const progress = step - cycle;
  const scroll = (1 - Math.cos(Math.PI * clamp((progress - 0.72) / 0.28))) / 2;
  const reveal = clamp(progress / 0.62 + ((pointer.x - WIDTH / 2) * pointer.strength) / 220);
  const count = 13;
  ctx.font = `500 15px ${font}`;
  ctx.fillStyle = "#a78bfa";
  ctx.fillText("❯", 40, HEIGHT / 2);

  for (let i = -4; i <= 5; i++) {
    const index = (cycle + i + keys.length) % keys.length;
    const distance = i - scroll;
    const y = HEIGHT / 2 + distance * 38;
    ctx.globalAlpha = clamp(1 - Math.abs(distance) / 4.6) ** 1.8;
    ctx.textAlign = "left";
    ctx.fillStyle = "#f6f5fc";
    ctx.fillText(keys[index]!, 67, y);
    ctx.fillStyle = "#9893ab";
    ctx.fillText("=", 211, y);
    ctx.textAlign = "center";
    const masked = i < 0 ? count : i > 0 ? 0 : Math.floor(count * reveal);
    for (let j = 0; j < count; j++) {
      const seed = noise(index * count + j);
      const scatter = Math.max(0, -distance - 1) ** 2;
      const x = 242 + j * 11.5 + seed * scatter * 5;
      ctx.fillStyle = j < masked ? "#c0abff" : "#aaa5b8";
      ctx.fillText(j < masked ? "•" : glyph(seed, time), x, y + (seed - 0.5) * scatter * 2);
    }
    if (i === 0 && progress < 0.72) {
      ctx.fillStyle = "#bba2ff";
      ctx.fillRect(238 + masked * 11.5, y - 9, 8, 17);
    }
  }
};

function orbScene(): Draw {
  const points: { x: number; y: number; z: number; seed: number }[] = [];
  const rings = 86;
  for (let row = 1; row < rings; row++) {
    const latitude = Math.PI * (row / rings - 0.5);
    const count = Math.round(2 * rings * Math.cos(latitude));
    for (let i = 0; i < count; i++) {
      const longitude = ((i + (row % 2) / 2) / count) * Math.PI * 2;
      const ripple = 0.055 * Math.cos(latitude) * Math.sin(longitude * 3 + latitude * 4);
      const radius = Math.cos(latitude + ripple);
      points.push({
        x: radius * Math.cos(longitude),
        y: Math.sin(latitude + ripple),
        z: radius * Math.sin(longitude),
        seed: noise(points.length),
      });
    }
  }

  return (ctx, { time, font, pointer }) => {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const yaw = time * 0.18 + (pointer.x - WIDTH / 2) * pointer.strength * 0.0025;
    const tilt = 0.26 + (pointer.y - HEIGHT / 2) * pointer.strength * 0.002;
    const cx = Math.cos(yaw);
    const sx = Math.sin(yaw);
    const cy = Math.cos(tilt);
    const sy = Math.sin(tilt);
    ctx.translate(WIDTH / 2, HEIGHT / 2);
    ctx.rotate(-0.32);
    ctx.font = `600 8px ${font}`;
    for (const point of points) {
      const depth = sx * point.x + cx * point.z;
      const z = cy * depth + sy * point.y;
      if (z <= 0) continue;
      const x = cx * point.x - sx * point.z;
      const y = cy * point.y - sy * depth;
      const rim = (1 - z) ** 3;
      const light = clamp(0.14 + 0.85 * Math.max(0, z * 0.55 - x * 0.47 - y * 0.75) + 0.43 * rim);
      const size = 0.8 + 1.55 * light + z * 0.45;
      if (point.seed > 0.94 && z > 0.38 && Math.sin(time * 1.8 + point.seed * 132) > 0.55) {
        ctx.fillStyle = tone(light + 0.32);
        ctx.fillText(glyph(point.seed, time), x * 149, y * 149);
      } else {
        ctx.fillStyle = tone(light);
        ctx.fillRect(x * 149 - size / 2, y * 149 - size / 2, size, size);
      }
    }
  };
}
