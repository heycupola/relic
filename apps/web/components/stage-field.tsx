"use client";

import { cn } from "@repo/ui/lib/utils";
import { useEffect, useRef } from "react";
import { type Surface, useCanvas, useReducedMotion } from "./dots";

// The dots stand as far apart as those of the seam between two sections, and in the same columns.
const PITCH = 8;
const BASE_RADIUS = 0.7;
const BASE_ALPHA = 0.16;
const LANE_RADIUS = 1;
const LANE_ALPHA = 0.34;
const HALO_GAIN = 2.3;
const WAKE_GAIN = 2.3;
// A value on its way lights the rows of dots above and below it: this much of each, from the lane out.
const WAKE_ROWS = [1, 0.95, 0.74, 0.42, 0.16] as const;
const WAKE_SPAN = WAKE_ROWS.length * 2 - 1;
const ALPHA_STEPS = 8;
// Seconds in which a halo comes and goes, and in which the wake behind a value dies down.
const HALO_TIME = 0.16;
const WAKE_TIME = 0.34;
const RIPPLE_MS = 760;
const WAVE_MS = 1300;
const BEAT_MS = 1150;
// A band of light crosses the floor once when a scene comes on.
const SWEEP_MS = 1100;
const SWEEP_GAIN = 1.25;
const SWEEP_WIDTH = 52;
const SWEEP_LEAN = 0.4;
// What a place has around it while nothing happens there, as a share of a full halo.
const PAD = 0.26;
// The floor lights up under the pointer, this far around it.
const POINTER_REACH = 58;
const POINTER_GAIN = 1.15;
const POINTER_TIME = 0.12;

const TONES = ["", "ink", "red"] as const;
type Tone = (typeof TONES)[number];

interface Ripple {
  since: number;
  tone: Tone;
  /** The ripple crosses the whole stage. */
  far: boolean;
}

/** The light around one place of the stage. */
interface Halo {
  tone: Tone;
  /** The colour its dots have. It outlives `tone` while the halo fades. */
  shown: Tone;
  level: number;
  wave: string | undefined;
  beat: number;
  ripples: Ripple[];
}

interface Field {
  /** The page around the canvas may have changed since the last frame. */
  dirty: boolean;
  /** Nothing is on its way and nothing fades: the next frame would be the same as the last. */
  calm: boolean;
  painted: number;
  halos: Map<Element, Halo>;
  /** How much light the wake of a value has left in each dot around the lane, and in which colour. */
  wake: Float32Array;
  wakeTone: Uint8Array;
  /** Where each value on its way was at the last frame. */
  flights: Map<Element, number>;
  /** When the band of light set out, or 0. */
  sweep: number;
  /** Where the pointer is over the stage, where its light has got to, and how bright that is. */
  pointer: { x: number; y: number; over: boolean };
  glow: { x: number; y: number; level: number };
}

const toneOf = (value: string | undefined): Tone =>
  value === "ink" || value === "red" ? value : "";

/** How much of a halo reaches a dot that stands `distance` pixels from the middle of its place. */
function ring(distance: number, inner: number, extent: number) {
  const beyond = distance - inner;
  if (beyond < -6) return 0;
  if (beyond < 0) return (beyond + 6) / 6;
  return Math.max(0, 1 - beyond / extent) ** 1.7;
}

function paint(field: Field, { ctx, width, height, still }: Surface) {
  const canvas = ctx.canvas;
  const root = canvas.parentElement;
  if (!root) return;
  const now = performance.now();
  const passed = field.painted ? Math.min(0.1, (now - field.painted) / 1000) : 0;
  field.painted = now;
  field.dirty = false;

  const box = canvas.getBoundingClientRect();
  const middle = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2 - box.left,
      y: rect.top + rect.height / 2 - box.top,
      rect,
    };
  };

  const columns = Math.max(1, Math.round(width / PITCH));
  const pitch = width / columns;
  const lanes = [...root.querySelectorAll("[data-lane]")].map((element) => {
    const { y, rect } = middle(element);
    return { from: rect.left - box.left, to: rect.right - box.left, y };
  });
  // One row of dots runs through the lane. The other rows follow from it.
  const laneY = lanes[0]?.y ?? height / 2;
  const first = laneY - Math.floor(laneY / pitch) * pitch;
  const laneRow = Math.round((laneY - first) / pitch);

  // Words stand on a clear patch of the floor.
  const clear = [...root.querySelectorAll("[data-clear]")].map((element) => {
    const rect = element.getBoundingClientRect();
    return [
      rect.left - box.left - 5,
      rect.right - box.left + 5,
      rect.top - box.top - 3,
      rect.bottom - box.top + 3,
    ] as const;
  });

  let busy = false;

  const places = [...root.querySelectorAll<HTMLElement>("[data-halo]")].map((element) => {
    const { x, y, rect } = middle(element);
    const tone = toneOf(element.dataset.halo);
    let halo = field.halos.get(element);
    if (!halo) {
      halo = { tone: "", shown: "", level: 0, wave: element.dataset.wave, beat: 0, ripples: [] };
      field.halos.set(element, halo);
    }
    if (tone !== halo.tone) {
      halo.tone = tone;
      if (tone) {
        halo.shown = tone;
        if (!still) halo.ripples.push({ since: now, tone, far: false });
        halo.beat = now;
      }
    }
    if (element.dataset.wave !== halo.wave) {
      halo.wave = element.dataset.wave;
      if (!still) halo.ripples.push({ since: now, tone: "ink", far: true });
    }
    // A place that is at work sends out a ripple from time to time.
    if (element.dataset.live !== undefined && tone && !still) {
      busy = true;
      if (now - halo.beat >= BEAT_MS) {
        halo.beat = now;
        halo.ripples.push({ since: now, tone, far: false });
      }
    }
    const target = tone ? 1 : 0;
    halo.level = still
      ? target
      : halo.level + (target - halo.level) * (1 - Math.exp(-passed / HALO_TIME));
    if (Math.abs(target - halo.level) < 0.01) halo.level = target;
    else busy = true;
    halo.ripples = halo.ripples.filter(
      (ripple) => now - ripple.since < (ripple.far ? WAVE_MS : RIPPLE_MS),
    );
    if (halo.ripples.length) busy = true;
    const inner = (rect.width / 2) * 0.9;
    const extent = Math.min(64, Math.max(30, (rect.width / 2) * 0.72));
    return {
      x,
      y,
      halo,
      pad: element.dataset.pad !== undefined,
      inner,
      extent,
      // Beyond this, a place has no light of its own, unless a ripple of it crosses the whole stage.
      reach: halo.ripples.some((ripple) => ripple.far)
        ? Number.POSITIVE_INFINITY
        : inner + extent * 2.6,
    };
  });
  for (const element of field.halos.keys()) {
    if (!element.isConnected) field.halos.delete(element);
  }

  // The wake: a value on its way lights the dots around it, and they go out behind it.
  if (field.wake.length !== columns * WAKE_SPAN) {
    field.wake = new Float32Array(columns * WAKE_SPAN);
    field.wakeTone = new Uint8Array(columns);
  }
  const { wake, wakeTone } = field;
  let trailing = false;
  for (let line = 0; line < WAKE_SPAN; line++) {
    // The rows far from the lane go out first, so the wake comes to a point behind the value.
    const away = Math.abs(line - (WAKE_ROWS.length - 1));
    const fade = Math.exp(-passed / (WAKE_TIME * (1 - 0.17 * away)));
    for (let index = line * columns; index < (line + 1) * columns; index++) {
      const value = wake[index]! * fade;
      wake[index] = value < 0.015 ? 0 : value;
      trailing ||= value >= 0.015;
    }
  }
  const flights = still ? [] : [...root.querySelectorAll<HTMLElement>("[data-flight]")];
  for (const element of flights) {
    const { x } = middle(element);
    // The value is as wide as what it carries. It lights everything it has passed since the last frame.
    const half = (element.firstElementChild?.getBoundingClientRect().width ?? 0) / 2 + 10;
    const last = field.flights.get(element) ?? x;
    field.flights.set(element, x);
    // A value that has arrived stays on the page for a while. It leaves no light where it stands.
    if (Math.abs(x - last) < 0.25) continue;
    busy = true;
    const [left, right] = [Math.min(x, last) - half, Math.max(x, last) + half];
    const tone = TONES.indexOf(toneOf(element.dataset.flight));
    const start = Math.max(0, Math.floor((left - 16) / pitch));
    const end = Math.min(columns - 1, Math.ceil((right + 16) / pitch));
    for (let column = start; column <= end; column++) {
      const at = (column + 0.5) * pitch;
      const outside = Math.max(left - at, at - right, 0);
      if (outside < 6) wakeTone[column] = tone;
      for (let line = 0; line < WAKE_SPAN; line++) {
        const away = Math.abs(line - (WAKE_ROWS.length - 1));
        const light = Math.exp(-((outside / (10 - away * 1.5)) ** 2)) * WAKE_ROWS[away]!;
        const index = line * columns + column;
        if (light > wake[index]!) wake[index] = light;
      }
    }
  }
  for (const element of field.flights.keys()) {
    if (!element.isConnected) field.flights.delete(element);
  }
  if (trailing) busy = true;

  // How far the band of light has got, from 0 to 1.
  let sweeping = 1;
  if (field.sweep) {
    sweeping = still ? 1 : (now - field.sweep) / SWEEP_MS;
    if (sweeping < 1) busy = true;
    else field.sweep = 0;
  }
  const front = -2 * SWEEP_WIDTH + (width + 4 * SWEEP_WIDTH) * sweeping;
  const band = Math.min(1, sweeping * 5, (1 - sweeping) * 5);

  // The light under the pointer follows it, a little behind.
  const { pointer, glow } = field;
  const lit = still || !pointer.over ? 0 : 1;
  if (still) glow.level = 0;
  else if (glow.level !== lit || pointer.over) {
    const step = 1 - Math.exp(-passed / POINTER_TIME);
    if (glow.level < 0.02 && lit) [glow.x, glow.y] = [pointer.x, pointer.y];
    glow.x += (pointer.x - glow.x) * step;
    glow.y += (pointer.y - glow.y) * step;
    glow.level += (lit - glow.level) * step;
    const arrived = Math.hypot(pointer.x - glow.x, pointer.y - glow.y) < 0.5;
    if (Math.abs(lit - glow.level) < 0.01) glow.level = lit;
    if (glow.level !== lit || (lit && !arrived)) busy = true;
  }
  field.calm = !busy;

  const paths = TONES.map(() => Array.from({ length: ALPHA_STEPS + 1 }, () => new Path2D()));
  const across = Math.hypot(width, height);

  for (let row = 0, y = first; y < height - 2; row++, y += pitch) {
    if (y < 2) continue;
    // The dots thin out towards the top and the bottom of the stage, and so does the light.
    const edge = Math.min(1, y / 44, (height - y) / 44);
    const rim = Math.min(1, y / 30, (height - y) / 30);
    const beside = row - laneRow;
    const words = clear.filter(([, , top, bottom]) => y > top && y < bottom);
    for (let column = 0; column < columns; column++) {
      const x = (column + 0.5) * pitch;
      if (words.some(([left, right]) => x > left && x < right)) continue;
      let radius = BASE_RADIUS;
      let alpha = BASE_ALPHA * edge;
      let tone = 0;
      let most = 0.04;

      if (beside === 0) {
        for (const lane of lanes) {
          if (x >= lane.from && x <= lane.to) {
            radius = LANE_RADIUS;
            alpha = LANE_ALPHA;
          }
        }
      }
      if (Math.abs(beside) < WAKE_ROWS.length) {
        // A plain value is the colour of the dots themselves, so its wake needs less of it.
        const light =
          wake[(beside + WAKE_ROWS.length - 1) * columns + column]! * (wakeTone[column] ? 1 : 0.72);
        if (light > 0) {
          radius += WAKE_GAIN * light;
          alpha += (1 - alpha) * Math.min(1, light * 1.5);
          if (light > most) {
            most = light;
            tone = wakeTone[column]!;
          }
        }
      }
      if (sweeping < 1) {
        const light =
          Math.exp(-(((x - (y - height / 2) * SWEEP_LEAN - front) / SWEEP_WIDTH) ** 2)) *
          band *
          rim;
        radius += SWEEP_GAIN * light;
        alpha += (0.55 - alpha) * light;
      }
      // The light of the pointer stays on the floor: it does not show through an object.
      let open = glow.level
        ? glow.level * Math.exp(-((Math.hypot(x - glow.x, y - glow.y) / POINTER_REACH) ** 2)) * rim
        : 0;
      for (const place of places) {
        const { halo } = place;
        const distance = Math.hypot(x - place.x, y - place.y);
        if (open > 0.01 && distance < place.inner) {
          open *= Math.max(0, 1 - (place.inner - distance) / 6);
        }
        if (distance > place.reach) continue;
        const around = ring(distance, place.inner, place.extent);
        if (place.pad && around > 0) {
          const rest = PAD * around * (1 - halo.level) * rim;
          radius += HALO_GAIN * rest;
          alpha += (1 - alpha) * rest * 1.25;
        }
        if (!halo.level && !halo.ripples.length) continue;
        let light = halo.level * around;
        let colour = halo.shown;
        for (const ripple of halo.ripples) {
          const age = (now - ripple.since) / (ripple.far ? WAVE_MS : RIPPLE_MS);
          const front =
            place.inner + (1 - (1 - age) ** 2) * (ripple.far ? across : place.extent * 1.9);
          if (distance < place.inner - 6) continue;
          const bump =
            Math.exp(-(((distance - front) / (ripple.far ? 11 : 8)) ** 2)) *
            (1 - age) ** (ripple.far ? 0.7 : 1.2) *
            (ripple.far ? 0.8 : 0.9);
          if (bump > light) colour = ripple.tone;
          light += bump;
        }
        light *= rim;
        if (light <= 0.01) continue;
        radius += HALO_GAIN * Math.min(1.15, light);
        alpha += (1 - alpha) * Math.min(1, light * 1.25);
        if (light > most) {
          most = light;
          tone = TONES.indexOf(colour);
        }
      }

      if (open > 0.01) {
        radius += POINTER_GAIN * open;
        alpha += (0.6 - Math.min(0.6, alpha)) * open;
      }

      const path = paths[tone]![Math.round(Math.min(1, alpha) * ALPHA_STEPS)]!;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, Math.PI * 2);
    }
  }

  const style = getComputedStyle(canvas);
  const colours = [
    style.color,
    style.getPropertyValue("--halo").trim(),
    style.getPropertyValue("--leak").trim(),
  ];
  paths.forEach((steps, tone) => {
    ctx.fillStyle = colours[tone] || style.color;
    steps.forEach((path, step) => {
      if (!step) return;
      ctx.globalAlpha = step / ALPHA_STEPS;
      ctx.fill(path);
    });
  });
  ctx.globalAlpha = 1;
}

interface StageFieldProps {
  /** Changes when the scene around the field shows something else. */
  state: string;
  /** A new number sends a band of light over the floor once. */
  sweep?: number;
  /** Set while nobody can see the stage, so that it is not painted. */
  paused?: boolean;
  className?: string;
}

/**
 * The floor of a stage: a field of dots that reads the page around it. A place marked `data-halo`
 * gets light around it (and a little of it at all times with `data-pad`), a `data-lane` a row of
 * dots, and a `data-flight` leaves a wake on its way. The floor also lights up under the pointer.
 * The field stands still until one of these changes.
 */
export function StageField({ state, sweep = 0, paused = false, className }: StageFieldProps) {
  const field = useRef<Field>(null);
  field.current ??= {
    dirty: true,
    calm: false,
    painted: 0,
    halos: new Map(),
    wake: new Float32Array(0),
    wakeTone: new Uint8Array(0),
    flights: new Map(),
    sweep: 0,
    pointer: { x: 0, y: 0, over: false },
    glow: { x: 0, y: 0, level: 0 },
  };
  const still = useReducedMotion();
  const ref = useCanvas(
    paused ? null : (surface) => field.current && paint(field.current, surface),
    [paused, still && state],
    () => field.current !== null && !field.current.dirty && field.current.calm,
  );

  useEffect(() => {
    if (!field.current) return;
    field.current.dirty = true;
    // The next frame starts from this moment, not from the last time something moved.
    if (field.current.calm) field.current.painted = 0;
    if (sweep) field.current.sweep = performance.now();
  }, [sweep]);

  useEffect(() => {
    if (!field.current) return;
    field.current.dirty = true;
    if (field.current.calm) field.current.painted = 0;
  }, [state]);

  // A mouse or a pen lights the floor where it points. A finger has no place to rest, so it does not.
  useEffect(() => {
    const stage = ref.current?.parentElement;
    if (!stage || paused) return;
    const wake = () => {
      if (!field.current) return;
      field.current.dirty = true;
      if (field.current.calm) field.current.painted = 0;
    };
    const move = (event: PointerEvent) => {
      if (!field.current || event.pointerType === "touch") return;
      const box = stage.getBoundingClientRect();
      Object.assign(field.current.pointer, {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
        over: true,
      });
      wake();
    };
    const leave = () => {
      if (!field.current?.pointer.over) return;
      field.current.pointer.over = false;
      wake();
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", leave);
    return () => {
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", leave);
      leave();
    };
  }, [ref, paused]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 size-full text-foreground", className)}
    />
  );
}
