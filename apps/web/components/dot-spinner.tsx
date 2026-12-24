import { cn } from "@repo/ui/lib/utils";
import styles from "./dot-spinner.module.css";

/**
 * What the dots draw while they work:
 * - `bits`: a 0 that scatters and lands as a 1, for saving and other plain work.
 * - `lock`: a cloud that closes into a padlock, for keys, decryption and unlocking.
 * - `atom`: dots on two orbits, while another service or device has to answer.
 */
export type DotSpinnerShape = "bits" | "lock" | "atom";

type Point = readonly [x: number, y: number];
/** A dot of one frame. `light` goes from 0 to 1. */
type Dot = readonly [x: number, y: number, light: number];

const BOX = 24;
// The CSS animation has to step through as many frames as the strip has.
const FRAMES = 60;
const LEVELS = [
  { opacity: 0.3, size: 1.9 },
  { opacity: 0.6, size: 2.3 },
  { opacity: 1, size: 2.8 },
] as const;

const ZERO = [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."];
const ONE = ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."];
const LOCK = [".###.", ".#.#.", "#####", "##.##", "##.##", "#####"];

function points(rows: readonly string[], pitch: number): Point[] {
  const left = BOX / 2 - ((rows[0]!.length - 1) * pitch) / 2;
  const top = BOX / 2 - ((rows.length - 1) * pitch) / 2;
  return rows.flatMap((row, y) =>
    [...row].flatMap((cell, x) =>
      cell === "#" ? [[left + x * pitch, top + y * pitch] as const] : [],
    ),
  );
}

const ease = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/** Where a dot is in the cloud. The golden angle spreads the dots evenly, and the cloud turns. */
function cloud(index: number, count: number, turn: number): Point {
  const angle = index * 2.39996 + turn * Math.PI * 2;
  const radius = 3 + 7.6 * Math.sqrt((index + 0.5) / count);
  return [BOX / 2 + Math.cos(angle) * radius, BOX / 2 + Math.sin(angle) * radius];
}

/** Moves the dots from one drawing through the cloud into the next one. */
function morph(from: readonly Point[], to: readonly Point[], progress: number, turn: number) {
  const count = Math.max(from.length, to.length);
  return Array.from({ length: count }, (_, index): Dot => {
    // The dots leave one after the other, so the drawing crumbles instead of jumping.
    const own = progress * 1.35 - ((index * 7) % count) * (0.35 / count);
    const out = ease(own * 2);
    const back = ease(own * 2 - 1);
    const [ax, ay] = from[index % from.length]!;
    const [bx, by] = to[index % to.length]!;
    const [cx, cy] = cloud(index, count, turn);
    const x = ax + (cx - ax) * out;
    const y = ay + (cy - ay) * out;
    return [x + (bx - x) * back, y + (by - y) * back, 1 - 0.75 * (out - back)];
  });
}

/** How far the dots are between two drawings. Each drawing first stands still for a moment. */
const passage = (time: number, hold: number) => Math.max(0, (time - hold) / (1 - hold));

const SHAPES: Record<DotSpinnerShape, (time: number) => Dot[]> = {
  bits(time) {
    const [zero, one] = [points(ZERO, 3.3), points(ONE, 3.3)];
    const half = (time * 2) % 1;
    const progress = passage(half, 0.35);
    return time < 0.5
      ? morph(zero, one, progress, progress * 0.3)
      : morph(one, zero, progress, progress * 0.3);
  },
  lock(time) {
    const lock = points(LOCK, 3.6);
    const progress = passage(time, 0.25);
    return morph(lock, lock, progress, progress * 0.6);
  },
  atom(time) {
    // Two dots run on each orbit, opposite each other, and each one pulls a tail.
    const orbits = [Math.PI / 4, -Math.PI / 4].flatMap((tilt, orbit) =>
      Array.from({ length: 12 }, (_, index): Dot => {
        const behind = (index % 6) / 6;
        const lap = time * 1.5 + orbit * 0.25 + Math.floor(index / 6) * 0.5 - behind * 0.26;
        const [x, y] = [Math.cos(lap * Math.PI * 2) * 10.4, Math.sin(lap * Math.PI * 2) * 4.2];
        return [
          BOX / 2 + x * Math.cos(tilt) - y * Math.sin(tilt),
          BOX / 2 + x * Math.sin(tilt) + y * Math.cos(tilt),
          1 - behind,
        ];
      }),
    );
    return [...orbits, [BOX / 2, BOX / 2, 1]];
  },
};

const strips = new Map<DotSpinnerShape, string[]>();

/** All frames side by side, as one path for each level of light. */
function strip(shape: DotSpinnerShape) {
  let paths = strips.get(shape);
  if (!paths) {
    const levels = LEVELS.map(() => "");
    for (let frame = 0; frame < FRAMES; frame++) {
      for (const [x, y, light] of SHAPES[shape](frame / FRAMES)) {
        const level = Math.min(LEVELS.length - 1, Math.floor(light * LEVELS.length));
        // A line without a length has round ends, which makes it a dot.
        levels[level] += `M${(frame * BOX + x).toFixed(1)} ${y.toFixed(1)}h0`;
      }
    }
    paths = levels;
    strips.set(shape, paths);
  }
  return paths;
}

interface DotSpinnerProps {
  shape?: DotSpinnerShape;
  /** Stands before the words of a button that is not a flex box. */
  inline?: boolean;
  /** Sets the size and the colour. By default, it takes the space of a `size-4` icon. */
  className?: string;
}

/**
 * A small loop of dots for work in progress. It is a strip of drawn frames that CSS moves by one
 * frame at a time, so it keeps running while the page derives a key. With reduced motion, it shows
 * the first frame.
 */
export function DotSpinner({ shape = "bits", inline, className }: DotSpinnerProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative -m-px inline-block size-4.5 shrink-0 overflow-hidden",
        inline && "me-2 align-middle",
        className,
      )}
    >
      <svg
        viewBox={`0 0 ${BOX * FRAMES} ${BOX}`}
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        className={styles.strip}
      >
        {strip(shape).map((path, level) => (
          <path
            key={LEVELS[level]!.size}
            d={path}
            strokeWidth={LEVELS[level]!.size}
            opacity={LEVELS[level]!.opacity}
          />
        ))}
      </svg>
    </span>
  );
}
