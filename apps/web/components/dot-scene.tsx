"use client";

import { cn } from "@repo/ui/lib/utils";
import { useRef } from "react";
import { DOT_FILTER, type Surface, TONES, useCanvas } from "./dots";

/** What a drawing gets on each frame. Its units are dots, not pixels. */
export interface Drawing {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Seconds since `state` changed. */
  time: number;
  /** Moves a number towards its target, so a drawing glides from one state to the next. */
  glide: (name: string, target: number, rate?: number) => number;
}

/**
 * Paints in grey on a tiny canvas, where one pixel becomes one dot: black is empty and white is the
 * brightest dot. Pure red marks something that is out in the open.
 */
export type Draw = (drawing: Drawing) => void;

interface Store {
  canvas: HTMLCanvasElement;
  light: Float32Array;
  alert: Float32Array;
  values: Map<string, number>;
}

const RED = "#e5484d";

function paintScene(store: Store, draw: Draw, cell: number, surface: Surface) {
  const cols = Math.max(1, Math.round(surface.width / cell));
  const rows = Math.max(1, Math.round(surface.height / cell));
  const small = store.canvas.getContext("2d", { willReadFrequently: true });
  if (!small) return;
  const resized = store.canvas.width !== cols || store.canvas.height !== rows;
  if (resized) {
    store.canvas.width = cols;
    store.canvas.height = rows;
    store.light = new Float32Array(cols * rows);
    store.alert = new Float32Array(cols * rows);
  }
  small.setTransform(1, 0, 0, 1, 0, 0);
  small.globalAlpha = 1;
  small.fillStyle = "#000";
  small.fillRect(0, 0, cols, rows);
  draw({
    ctx: small,
    width: cols,
    height: rows,
    // A still drawing shows how the movement ends.
    time: surface.still ? 60 : surface.time,
    glide: (name, target, rate = 0.16) => {
      const current = store.values.get(name) ?? target;
      const next = surface.still ? target : current + (target - current) * rate;
      store.values.set(name, next);
      return next;
    },
  });

  const { data } = small.getImageData(0, 0, cols, rows);
  const { ctx } = surface;
  const stepX = surface.width / cols;
  const stepY = surface.height / rows;
  const size = Math.min(stepX, stepY);
  const tones = TONES.map(() => new Path2D());
  const red = new Path2D();

  for (let index = 0; index < cols * rows; index++) {
    const [r, g] = [data[index * 4]! / 255, data[index * 4 + 1]! / 255];
    // Every dot takes its own time to reach its light, so shapes dissolve into each other.
    const rate = surface.still || resized ? 1 : 0.22 + ((index * 7919) % 97) / 240;
    const light = store.light[index]! + (r - store.light[index]!) * rate;
    const alert = store.alert[index]! + ((r > 0.1 ? (r - g) / r : 0) - store.alert[index]!) * rate;
    store.light[index] = light;
    store.alert[index] = alert;
    if (light < 0.05) continue;
    const radius = size * Math.min(1, light / 0.18) * (0.2 + 0.28 * light ** 0.6);
    const path = alert > 0.5 ? red : tones[TONES.findIndex(([limit]) => light <= limit)]!;
    const [cx, cy] = [((index % cols) + 0.5) * stepX, (Math.floor(index / cols) + 0.5) * stepY];
    path.moveTo(cx + radius, cy);
    path.arc(cx, cy, radius, 0, Math.PI * 2);
  }
  tones.forEach((path, index) => {
    ctx.fillStyle = TONES[index]![1];
    ctx.fill(path);
  });
  ctx.fillStyle = RED;
  ctx.fill(red);
}

interface DotSceneProps {
  draw: Draw;
  /** Changes when the drawing should move to another state. */
  state: string;
  /** Size of one dot with its space, in pixels. */
  cell?: number;
  className?: string;
}

/** A drawing made of dots, in the style of the hero lock, that reacts to what people do. */
export function DotScene({ draw, state, cell = 5, className }: DotSceneProps) {
  const store = useRef<Store | null>(null);
  const ref = useCanvas(
    (surface) => {
      store.current ??= {
        canvas: document.createElement("canvas"),
        light: new Float32Array(0),
        alert: new Float32Array(0),
        values: new Map(),
      };
      // Smaller dots on a narrow screen, so the drawings keep their shape.
      paintScene(store.current, draw, surface.width < 420 ? Math.min(cell, 4) : cell, surface);
    },
    [draw, state, cell],
  );
  return (
    <canvas ref={ref} aria-hidden="true" className={cn("block size-full", DOT_FILTER, className)} />
  );
}
