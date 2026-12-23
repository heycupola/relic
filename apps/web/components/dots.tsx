"use client";

import { cn } from "@repo/ui/lib/utils";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const FRAME_MS = 1000 / 24;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function watchMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether the reader has asked for less motion. It is false until the page runs in the browser. */
export function useReducedMotion() {
  return useSyncExternalStore(
    watchMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

export interface Surface {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Seconds of visible time. Stays at 0 with reduced motion. */
  time: number;
  /** True with reduced motion, when only one frame is painted. */
  still: boolean;
}

/**
 * Repaints a canvas while it is on screen. With reduced motion, it paints one still frame.
 * `settled` says that the next frame would be the same as the last, and then it is not painted.
 */
export function useCanvas(
  paint: ((surface: Surface) => void) | null,
  deps: readonly unknown[],
  settled?: () => boolean,
) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !paint) return;

    const motion = window.matchMedia(REDUCED_MOTION);
    let visible = false;
    let request = 0;
    let previous = 0;
    let time = 0;

    const draw = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      if (
        canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)
      ) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      paint({ ctx, width, height, time, still: motion.matches });
    };
    const tick = (now: number) => {
      if (!visible || document.hidden) return;
      if (!motion.matches) request = requestAnimationFrame(tick);
      if (previous && now - previous < FRAME_MS - 2) return;
      if (previous && settled?.()) return;
      time = motion.matches ? 0 : time + (previous ? Math.min(0.1, (now - previous) / 1000) : 0);
      previous = now;
      draw();
    };
    const sync = () => {
      cancelAnimationFrame(request);
      previous = 0;
      tick(performance.now());
    };

    const intersection = new IntersectionObserver((entries) => {
      // When several changes arrive at once, the last one says where the canvas is now.
      visible = Boolean(entries.at(-1)?.isIntersecting);
      sync();
    });
    const resize = new ResizeObserver(sync);
    // The dots take their colour from the theme, which a still frame would otherwise miss.
    const theme = new MutationObserver(sync);
    intersection.observe(canvas);
    resize.observe(canvas);
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);

    return () => {
      cancelAnimationFrame(request);
      intersection.disconnect();
      resize.disconnect();
      theme.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, deps);

  return ref;
}

const FIELD_CELL = 9;
const FIELD_LEVELS = 5;

function paintField({ ctx, width, height, time }: Surface) {
  const levels = Array.from({ length: FIELD_LEVELS }, () => new Path2D());
  for (let y = FIELD_CELL / 2; y < height + FIELD_CELL; y += FIELD_CELL) {
    for (let x = FIELD_CELL / 2; x < width + FIELD_CELL; x += FIELD_CELL) {
      const bend = Math.sin(y * 0.011 + time * 0.35) * 1.7 + Math.sin(x * 0.004 - time * 0.2);
      const wave = 0.5 + 0.5 * Math.sin(x * 0.0085 + y * 0.004 + bend + time * 0.25);
      const light = wave * wave;
      const radius = 0.5 + light * 3.4;
      const path = levels[Math.min(FIELD_LEVELS - 1, Math.floor(light * FIELD_LEVELS))]!;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  ctx.fillStyle = getComputedStyle(ctx.canvas).color;
  levels.forEach((path, level) => {
    ctx.globalAlpha = 0.16 + (level / (FIELD_LEVELS - 1)) * 0.5;
    ctx.fill(path);
  });
  ctx.globalAlpha = 1;
}

/** A slow wave of dots behind product scenes. */
export function DotField({ className }: { className?: string }) {
  const ref = useCanvas(paintField, []);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 size-full text-electric-ink", className)}
    />
  );
}

export type DotObjectName = "key" | "terminal" | "shield" | "cloud" | "padlock" | "rotate";

// Each file is an 8 by 8 sheet of one turn. A cell holds one dot: 0 is empty, 51 to 255 is its light.
const GRID = 48;
const SHEET = 8;
const FRAMES = SHEET * SHEET;
const FLOOR = 0.2;
export const TONES = [
  [0.1, "#1d1730"],
  [0.24, "#382a5c"],
  [0.38, "#5e43aa"],
  [0.5, "#7a60d2"],
  [0.62, "#9a84ea"],
  [0.76, "#bcacf5"],
  [0.9, "#ded6fd"],
  [2, "#ffffff"],
] as const;

/** The tones are made for a dark page. On a light one they are turned around. */
export const DOT_FILTER =
  "[filter:invert(1)_hue-rotate(180deg)_brightness(0.74)_saturate(1.1)] dark:[filter:saturate(0.83)]";

const sheets = new Map<DotObjectName, Promise<Uint8Array>>();

function loadSheet(name: DotObjectName) {
  let sheet = sheets.get(name);
  if (!sheet) {
    sheet = readSheet(name);
    sheet.catch(() => sheets.delete(name));
    sheets.set(name, sheet);
  }
  return sheet;
}

async function readSheet(name: DotObjectName) {
  const image = new Image();
  image.src = `/objects/${name}.webp`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = GRID * SHEET;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return Uint8Array.from({ length: data.length / 4 }, (_, index) => data[index * 4]!);
}

function paintObject(sheet: Uint8Array, seconds: number, { ctx, width, time }: Surface) {
  const position = ((time / seconds) * FRAMES) % FRAMES;
  const current = Math.floor(position);
  const blend = position - current;
  const start = (frame: number) =>
    (Math.floor(frame / SHEET) * GRID * SHEET + (frame % SHEET)) * GRID;
  const from = start(current);
  const to = start((current + 1) % FRAMES);
  const cell = width / GRID;
  const tones = TONES.map(() => new Path2D());

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const offset = y * GRID * SHEET + x;
      const value =
        ((sheet[from + offset] ?? 0) * (1 - blend) + (sheet[to + offset] ?? 0) * blend) / 255;
      if (value < 0.04) continue;
      const light = Math.max(0, (value - FLOOR) / (1 - FLOOR));
      const radius = cell * Math.min(1, value / FLOOR) * (0.24 + 0.4 * light ** 0.6);
      const path = tones[TONES.findIndex(([limit]) => light <= limit)]!;
      const [cx, cy] = [(x + 0.5) * cell, (y + 0.5) * cell];
      path.moveTo(cx + radius, cy);
      path.arc(cx, cy, radius, 0, Math.PI * 2);
    }
  }
  tones.forEach((path, index) => {
    ctx.fillStyle = TONES[index]![1];
    ctx.fill(path);
  });
}

interface DotObjectProps {
  name: DotObjectName;
  /** Length of one loop. */
  seconds?: number;
  className?: string;
}

/** A turning object drawn in dots, in the style of the hero lock. */
export function DotObject({ name, seconds = 9, className }: DotObjectProps) {
  const [sheet, setSheet] = useState<Uint8Array | null>(null);
  const ref = useCanvas(sheet && ((surface) => paintObject(sheet, seconds, surface)), [
    sheet,
    seconds,
  ]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        loadSheet(name).then(
          (data) => {
            if (!disposed) setSheet(data);
          },
          () => {
            // The object is decoration, so a failed download leaves the space empty.
          },
        );
      },
      { rootMargin: "400px" },
    );
    observer.observe(canvas);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [name, ref]);

  return (
    <canvas ref={ref} aria-hidden="true" className={cn("aspect-square", DOT_FILTER, className)} />
  );
}
