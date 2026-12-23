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
  | "key-cut"
  | "relic";

/** The colour of an object, or of its marked part. */
export type SwayTone = "ink" | "light" | "mute" | "red";

// Each file is a 4 by 4 sheet of one object, from its turn to one side to its turn to the other.
// Red holds the light of each dot, as in `DotObject`. Green marks the part that takes its own colour.
const GRID = 48;
const SHEET = 4;
const FRAMES = SHEET * SHEET;
const FLOOR = 0.2;
const CHANGE_MS = 360;
// A sway opens up in about `RISE` seconds and dies down in a few times `FALL`. A nudge pushes for `PUSH_MS`.
const RISE = 0.22;
const FALL = 0.7;
const PUSH_MS = 420;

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
  swaying: boolean;
  delay: number;
  /** A nudge that the next frame takes up, and the time in which it pushes the object. */
  nudged: boolean;
  pushFrom: number;
  pushUntil: number;
  /** How far the object is through its sway, in turns, and how wide it sways, from 0 to 1. */
  turn: number;
  reach: number;
  painted: number;
  /** What the canvas shows, once the object has come to rest and no change is under way. */
  rest: string | null;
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

const state = ({ name, tone, accent }: View) => `${name} ${tone} ${accent}`;

/** The canvas already shows the object as it is: at rest, in its last shape and colours. */
const settled = (view: View) =>
  !view.swaying &&
  !view.nudged &&
  view.rest === state(view) &&
  view.sheet.to === loaded.get(view.name);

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

  // An object at rest faces the reader. It sways while something goes on in it, and a nudge makes
  // it sway once: a little less each time, until it rests again.
  const passed = view.painted ? Math.min(0.1, (now - view.painted) / 1000) : 0;
  view.painted = now;
  if (view.nudged) {
    view.nudged = false;
    view.pushFrom = now + view.delay;
    view.pushUntil = view.pushFrom + PUSH_MS;
  }
  const pushed = !still && (view.swaying || (now >= view.pushFrom && now < view.pushUntil));
  view.reach = pushed
    ? view.reach + (1 - view.reach) * (1 - Math.exp(-passed / RISE))
    : view.reach * Math.exp(-passed / FALL);
  if (still || (!pushed && view.reach < 0.03)) {
    view.reach = 0;
    view.turn = 0;
  } else {
    view.turn += passed / view.seconds;
  }
  const sway = view.reach * Math.sin(view.turn * Math.PI * 2);
  const position = ((sway + 1) / 2) * (FRAMES - 1);
  const current = Math.min(FRAMES - 2, Math.floor(position));
  const blend = position - current;
  const start = (frame: number) =>
    (Math.floor(frame / SHEET) * GRID * SHEET + (frame % SHEET)) * GRID;
  const [first, second] = [start(current), start(current + 1)];

  const morph = progress(view.sheet, now, still);
  const previous = morph < 1 ? view.sheet.from : null;
  const [toned, accented] = [progress(view.tones, now, still), progress(view.accents, now, still)];
  const tones = mix(view.tones.from, view.tones.to, toned);
  const accents = mix(view.accents.from, view.accents.to, accented);
  const calm = view.reach === 0 && now >= view.pushUntil && morph + toned + accented >= 3;
  view.rest = calm ? state(view) : null;
  // The next frame may come much later. It starts from this one, not from the time in between.
  if (calm) view.painted = 0;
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
  /** The object keeps swaying while this is set: something is going on in it. */
  swaying?: boolean;
  /** A new number makes the object sway once and come to rest. Zero leaves it alone. */
  nudge?: number;
  /** Milliseconds before it answers a nudge, so that objects in a row do not move in step. */
  delay?: number;
  /** Set while nobody can see the object, so that it is not painted. */
  paused?: boolean;
  className?: string;
}

/**
 * An object drawn in dots, in the style of the hero lock. It stands still and faces the reader
 * until it is nudged or has something to do. Then it sways from side to side.
 */
export function SwayObject({
  name,
  tone = "ink",
  accent = "ink",
  seconds = 2.6,
  swaying = false,
  nudge = 0,
  delay = 0,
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
    swaying,
    delay,
    nudged: false,
    pushFrom: 0,
    pushUntil: 0,
    turn: 0,
    reach: 0,
    painted: 0,
    rest: null,
    sheet: { from: null, to: null, since: 0 },
    tones: { from: null, to: null, since: 0 },
    accents: { from: null, to: null, since: 0 },
  };
  Object.assign(view.current, { name, tone, accent, seconds, swaying, delay });

  // The next frame picks up a new state. With reduced motion there is none, so the object is painted again.
  const still = useReducedMotion();
  const ref = useCanvas(
    paused ? null : (surface) => view.current && paint(view.current, surface),
    [paused, ready, still && `${name} ${tone} ${accent}`],
    () => view.current !== null && settled(view.current),
  );

  useEffect(() => {
    if (nudge && view.current) view.current.nudged = true;
  }, [nudge]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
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
