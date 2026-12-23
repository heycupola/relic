"use client";

import { cn } from "@repo/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { DOT_FILTER, type Surface, TONES, useCanvas, useReducedMotion } from "./dots";

export type SwayName =
  | "app"
  | "chest"
  | "chest-open"
  | "commits"
  | "commits-4"
  | "file"
  | "folder"
  | "guard"
  | "guard-stop"
  | "key"
  | "key-cut";

/** The colour of an object, or of its marked part. */
export type SwayTone = "ink" | "light" | "mute" | "red";

// Each file is a 4 by 4 sheet of one object, from its turn to one side to its turn to the other.
// Red holds the light of each dot, as in `DotObject`. Green marks the part that takes its own colour.
const GRID = 48;
const SHEET = 4;
const FRAMES = SHEET * SHEET;
const FLOOR = 0.2;
const CHANGE_MS = 360;

type Colour = readonly [red: number, green: number, blue: number];

function colours(hex: readonly string[]): readonly Colour[] {
  return hex.map((value) => {
    const number = Number.parseInt(value.slice(1), 16);
    return [number >> 16, (number >> 8) & 255, number & 255];
  });
}

const LIMITS = TONES.map(([limit]) => limit);
const PALETTES: Record<SwayTone, readonly Colour[]> = {
  ink: colours(TONES.map(([, colour]) => colour)),
  light: colours([
    "#34333d",
    "#565461",
    "#83818f",
    "#abaab6",
    "#cccbd4",
    "#e4e3ea",
    "#f4f3f7",
    "#ffffff",
  ]),
  mute: colours([
    "#17161b",
    "#25232b",
    "#37343f",
    "#484552",
    "#5b5767",
    "#716d7e",
    "#8b8797",
    "#a9a6b3",
  ]),
  red: colours([
    "#2a1014",
    "#571b22",
    "#9c2a33",
    "#cf3d47",
    "#ef5d63",
    "#f8908f",
    "#fdc9c6",
    "#ffffff",
  ]),
};

interface Sheet {
  light: Uint8Array;
  mark: Uint8Array;
}

const loading = new Map<SwayName, Promise<Sheet>>();
const loaded = new Map<SwayName, Sheet>();

function loadSheet(name: SwayName) {
  let sheet = loading.get(name);
  if (!sheet) {
    sheet = readSheet(name);
    sheet.then(
      (data) => loaded.set(name, data),
      () => loading.delete(name),
    );
    loading.set(name, sheet);
  }
  return sheet;
}

async function readSheet(name: SwayName): Promise<Sheet> {
  const image = new Image();
  image.src = `/objects/sway/${name}.webp`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = GRID * SHEET;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const cells = data.length / 4;
  const sheet = { light: new Uint8Array(cells), mark: new Uint8Array(cells) };
  for (let cell = 0; cell < cells; cell++) {
    sheet.light[cell] = data[cell * 4]!;
    sheet.mark[cell] = data[cell * 4 + 1]!;
  }
  return sheet;
}

/** Something that glides from one value to the next when the value changes. */
interface Glide<Value> {
  from: Value | null;
  to: Value | null;
  since: number;
}

interface View {
  name: SwayName;
  tone: SwayTone;
  accent: SwayTone;
  seconds: number;
  /** How far the object is through its sway, in turns. */
  turn: number;
  painted: number;
  sheet: Glide<Sheet>;
  tones: Glide<readonly Colour[]>;
  accents: Glide<readonly Colour[]>;
}

const ease = (value: number) => value * value * (3 - 2 * value);

function progress(glide: Glide<unknown>, now: number, still: boolean) {
  if (still || !glide.from) return 1;
  return ease(Math.min(1, (now - glide.since) / CHANGE_MS));
}

function mix(from: readonly Colour[] | null, to: readonly Colour[], amount: number) {
  if (!from || amount >= 1) return to;
  return to.map(
    (colour, index) =>
      colour.map((part, channel) => {
        const start = from[index]![channel]!;
        return start + (part - start) * amount;
      }) as unknown as Colour,
  );
}

/** Starts a glide towards `next`, from wherever the last one had got to. */
function turnTo(
  glide: Glide<readonly Colour[]>,
  next: readonly Colour[],
  now: number,
  still: boolean,
) {
  if (glide.to === next) return;
  glide.from = glide.to && mix(glide.from, glide.to, progress(glide, now, still));
  glide.to = next;
  glide.since = now;
}

const css = ([red, green, blue]: Colour) =>
  `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)})`;

function paint(view: View, { ctx, width, still }: Surface) {
  const now = performance.now();
  const target = loaded.get(view.name);
  if (target && view.sheet.to !== target) {
    view.sheet = { from: view.sheet.to, to: target, since: now };
  }
  turnTo(view.tones, PALETTES[view.tone], now, still);
  turnTo(view.accents, PALETTES[view.accent], now, still);
  const next = view.sheet.to;
  if (!next || !view.tones.to || !view.accents.to) return;

  // The sway goes on from where it was, so a change of speed does not make the object jump.
  const passed = view.painted ? Math.min(0.1, (now - view.painted) / 1000) : 0;
  view.painted = now;
  view.turn = still ? 0 : view.turn + passed / view.seconds;
  const position = ((Math.sin(view.turn * Math.PI * 2) + 1) / 2) * (FRAMES - 1);
  const current = Math.min(FRAMES - 2, Math.floor(position));
  const blend = position - current;
  const start = (frame: number) =>
    (Math.floor(frame / SHEET) * GRID * SHEET + (frame % SHEET)) * GRID;
  const [first, second] = [start(current), start(current + 1)];

  const morph = progress(view.sheet, now, still);
  const previous = morph < 1 ? view.sheet.from : null;
  const tones = mix(view.tones.from, view.tones.to, progress(view.tones, now, still));
  const accents = mix(view.accents.from, view.accents.to, progress(view.accents, now, still));
  const plain = LIMITS.map(() => new Path2D());
  const marked = LIMITS.map(() => new Path2D());
  const cell = width / GRID;
  const read = (data: Uint8Array, offset: number) =>
    ((data[first + offset] ?? 0) * (1 - blend) + (data[second + offset] ?? 0) * blend) / 255;

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const offset = y * GRID * SHEET + x;
      let value = read(next.light, offset);
      let mark = read(next.mark, offset);
      if (previous) {
        value = read(previous.light, offset) * (1 - morph) + value * morph;
        mark = read(previous.mark, offset) * (1 - morph) + mark * morph;
      }
      if (value < 0.04) continue;
      const light = Math.max(0, (value - FLOOR) / (1 - FLOOR));
      const radius = cell * Math.min(1, value / FLOOR) * (0.24 + 0.4 * light ** 0.6);
      const tone = LIMITS.findIndex((limit) => light <= limit);
      const path = (mark > 0.5 ? marked : plain)[tone]!;
      const [cx, cy] = [(x + 0.5) * cell, (y + 0.5) * cell];
      path.moveTo(cx + radius, cy);
      path.arc(cx, cy, radius, 0, Math.PI * 2);
    }
  }
  plain.forEach((path, index) => {
    ctx.fillStyle = css(tones[index]!);
    ctx.fill(path);
  });
  marked.forEach((path, index) => {
    ctx.fillStyle = css(accents[index]!);
    ctx.fill(path);
  });
}

// An object that turns into another one. Both sheets are fetched together, so the change does not wait.
const PARTNERS: Partial<Record<SwayName, SwayName>> = {
  chest: "chest-open",
  commits: "commits-4",
  guard: "guard-stop",
  key: "key-cut",
};

interface SwayObjectProps {
  /** A new name turns the dots of one object into those of the other. */
  name: SwayName;
  tone?: SwayTone;
  /** The colour of the marked part: the sheet in the folder, line 4 of the file, the prompt. */
  accent?: SwayTone;
  /** Length of one sway, there and back. */
  seconds?: number;
  /** Where in its sway the object starts, from 0 to 1, so that two objects do not move in step. */
  offset?: number;
  /** Set while nobody can see the object, so that it is not painted. */
  paused?: boolean;
  className?: string;
}

/** An object drawn in dots that sways from side to side, in the style of the hero lock. */
export function SwayObject({
  name,
  tone = "ink",
  accent = "ink",
  seconds = 8,
  offset = 0,
  paused = false,
  className,
}: SwayObjectProps) {
  const [ready, setReady] = useState(0);
  const view = useRef<View | null>(null);
  view.current ??= {
    name,
    tone,
    accent,
    seconds,
    turn: offset,
    painted: 0,
    sheet: { from: null, to: null, since: 0 },
    tones: { from: null, to: null, since: 0 },
    accents: { from: null, to: null, since: 0 },
  };
  Object.assign(view.current, { name, tone, accent, seconds });

  // A moving object picks up a new state with its next frame. A still one has to be painted again.
  const still = useReducedMotion();
  const ref = useCanvas(paused ? null : (surface) => view.current && paint(view.current, surface), [
    paused,
    ready,
    still && `${name} ${tone} ${accent}`,
  ]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        const partner = PARTNERS[name];
        for (const sheet of partner ? [name, partner] : [name]) {
          loadSheet(sheet).then(
            () => {
              if (!disposed) setReady((count) => count + 1);
            },
            () => {
              // The object is decoration, so a failed download leaves the space empty.
            },
          );
        }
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
