"use client";

import { useEffect, useRef } from "react";
import styles from "./footer-wordmark.module.css";
import { clamp, glyph, noise, sample, tone } from "./hero-art/graphics";

const LOGO_RATIO = 103 / 256;
// The name without the mark. It rises out of the bottom bar, so only its upper part is drawn.
const VISIBLE = 0.7;
const SLOPE = 0.38;

type Cell = { x: number; y: number; size: number; light: number; seed: number };

function layout(image: HTMLImageElement, width: number) {
  const pitch = Math.max(3.5, width / 176);
  const columns = Math.round(width / pitch);
  const rows = Math.round((width * LOGO_RATIO) / pitch);
  const pixels = sample(image, columns, rows);
  const cells: Cell[] = [];
  for (let i = 0; i < columns * Math.ceil(rows * VISIBLE); i++) {
    const alpha = pixels[i * 4 + 3]! / 255;
    if (alpha < 0.12) continue;
    const row = Math.floor(i / columns);
    const depth = row / (rows * VISIBLE);
    cells.push({
      x: ((i % columns) + 0.5) * pitch,
      y: (row + 0.5) * pitch,
      size: pitch * 0.47 * Math.sqrt(alpha) * (1 - depth * 0.45),
      light: 0.95 - depth * 0.6,
      seed: noise(i),
    });
  }
  return { cells, pitch };
}

// Matches the pacing of the hero lock: a pass, then a rest.
function sweep(seconds: number, width: number) {
  const phase = seconds % 12;
  return phase < 7 ? -0.15 * width + (phase / 7) * 1.4 * width : null;
}

export function FooterWordmark() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const font = getComputedStyle(canvas).fontFamily;
    const image = new Image();
    const target = { x: 0, y: 0, strength: 0 };
    const pointer = { ...target };
    let scene: ReturnType<typeof layout> | undefined;
    let width = 0;
    let height = 0;
    let time = 0;
    let visible = false;
    let disposed = false;
    let resting = false;
    let request = 0;
    let previous = 0;

    const draw = () => {
      if (!scene) return;
      const center = motion.matches ? null : sweep(time, width);
      const still = center === null && pointer.strength < 0.01;
      if (resting && still) return;
      resting = still;

      const { cells, pitch } = scene;
      const band = width * 0.09;
      const reach = Math.max(56, width * 0.11);
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `500 ${pitch * 1.6}px ${font}`;

      for (const { x, y, size, light, seed } of cells) {
        const wave =
          center === null ? 0 : clamp(1 - Math.abs(x + SLOPE * (y - height / 2) - center) / band);
        const proximity =
          pointer.strength * clamp(1 - Math.hypot(x - pointer.x, y - pointer.y) / reach);
        const reveal = Math.max(wave * 0.8, proximity);
        ctx.fillStyle = tone(light + reveal * 0.3);
        // Cells flip at different moments, so the edge scatters instead of forming a line.
        if (reveal > 0.15 + seed * 0.45) {
          const drift = proximity ** 2 * pitch * 1.6;
          const angle = seed * 2 * Math.PI + time * 0.8;
          ctx.fillText(
            glyph(seed, time * 0.55),
            x + Math.cos(angle) * drift,
            y + Math.sin(angle) * drift,
          );
        } else {
          ctx.beginPath();
          ctx.arc(x, y, size, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
    };

    const tick = (now: number) => {
      if (disposed || !visible || document.hidden || !scene) return;
      if (!motion.matches) request = requestAnimationFrame(tick);
      if (previous && now - previous < 32) return;
      const delta = previous ? Math.min(0.08, (now - previous) / 1000) : 0;
      previous = now;
      time += delta;
      const ease = 1 - Math.exp(-delta * 12);
      for (const key of ["x", "y", "strength"] as const) {
        pointer[key] += (target[key] - pointer[key]) * ease;
      }
      draw();
    };

    const sync = () => {
      cancelAnimationFrame(request);
      previous = 0;
      resting = false;
      if (motion.matches) target.strength = pointer.strength = 0;
      tick(performance.now());
    };

    const resize = new ResizeObserver(() => {
      if (!image.naturalWidth || canvas.clientWidth === width) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width) return;
      canvas.width = width * 2;
      canvas.height = height * 2;
      scene = layout(image, width);
      resting = false;
      draw();
    });
    const intersection = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });

    const move = (event: PointerEvent) => {
      if (motion.matches) return;
      const bounds = canvas.getBoundingClientRect();
      target.x = event.clientX - bounds.left;
      target.y = event.clientY - bounds.top;
      if (pointer.strength < 0.01) Object.assign(pointer, { x: target.x, y: target.y });
      target.strength = 1;
    };
    const leave = () => {
      target.strength = 0;
    };

    image.src = "/footer-wordmark.svg";
    image
      .decode()
      .then(() => {
        if (disposed) return;
        resize.observe(canvas);
        intersection.observe(canvas);
      })
      .catch(() => {
        // Decorative only: the link keeps its accessible name without the artwork.
      });
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("pointercancel", leave);

    return () => {
      disposed = true;
      cancelAnimationFrame(request);
      resize.disconnect();
      intersection.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("pointercancel", leave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block w-full font-mono ${styles.art}`}
      style={{ aspectRatio: 1 / (LOGO_RATIO * VISIBLE) }}
    />
  );
}
