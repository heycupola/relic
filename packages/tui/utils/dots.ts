/**
 * Loops of braille dots for work in progress, in three characters. The CLI and the TUI share them.
 * - `bits`: a 0 that scatters and lands as a 1, for plain work.
 * - `lock`: a cloud that closes into a padlock, for keys, passwords and encryption.
 * - `atom`: two tails that chase each other, while the server or a person has to answer.
 */
export type DotShape = "bits" | "lock" | "atom";

type Point = readonly [x: number, y: number];

// A braille character holds 2 by 4 dots.
const WIDTH = 6;
const HEIGHT = 4;
const BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;

const ZERO = points([".###..", ".#.#..", ".#.#..", ".###.."]);
const ONE = points(["..#...", ".##...", "..#...", ".###.."]);
const LOCK = points([".###..", ".#.#..", "#####.", "#####."]);
const TICK = points([".....#", "....#.", "#..#..", ".##..."]);
const CROSS = points([".#..#.", "..##..", "..##..", ".#..#."]);
const BANG = points(["..##..", "..##..", "......", "..##.."]);
const POINT = points(["......", "..##..", "..##..", "......"]);
const RING = [
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 1],
  [5, 2],
  [4, 3],
  [3, 3],
  [2, 3],
  [1, 3],
  [0, 2],
  [0, 1],
] as const satisfies readonly Point[];

const HOLD = 4;
const LENGTH = 14;

function points(rows: readonly string[]): Point[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === "#" ? [[x, y] as const] : [])),
  );
}

function braille(dots: readonly Point[]): string {
  const cells = Array.from({ length: WIDTH / 2 }, () => 0x2800);
  for (const [x, y] of dots) {
    const [column, row] = [Math.round(x), Math.round(y)];
    if (column < 0 || column >= WIDTH || row < 0 || row >= HEIGHT) continue;
    cells[column >> 1]! |= BITS[row]![column % 2]!;
  }
  return String.fromCharCode(...cells);
}

function ease(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** Moves the dots from one drawing through a turning cloud into the next one. */
function morph(from: readonly Point[], to: readonly Point[], progress: number): string {
  const count = Math.max(from.length, to.length);
  return braille(
    Array.from({ length: count }, (_, index) => {
      // The dots leave one after the other, so the drawing crumbles instead of jumping.
      const own = progress * 1.35 - ((index * 7) % count) * (0.35 / count);
      const out = ease(own * 2);
      const back = ease(own * 2 - 1);
      const [ax, ay] = from[index % from.length]!;
      const [bx, by] = to[index % to.length]!;
      // The golden angle spreads the dots evenly over the cloud.
      const angle = index * 2.39996 + progress * 2.4;
      const radius = Math.sqrt((index + 0.5) / count);
      const x = ax + ((WIDTH - 1) / 2 + Math.cos(angle) * radius * 3 - ax) * out;
      const y = ay + ((HEIGHT - 1) / 2 + Math.sin(angle) * radius * 2 - ay) * out;
      return [x + (bx - x) * back, y + (by - y) * back] as const;
    }),
  );
}

/** A drawing that stands still for a moment and then turns into the next one. */
function passage(from: readonly Point[], to: readonly Point[]): string[] {
  return Array.from({ length: LENGTH }, (_, frame) =>
    morph(from, to, Math.max(0, (frame - HOLD) / (LENGTH - HOLD))),
  );
}

export const DOT_INTERVAL = 80;

export const DOT_FRAMES: Record<DotShape, readonly string[]> = {
  bits: [...passage(ZERO, ONE), ...passage(ONE, ZERO)],
  lock: passage(LOCK, LOCK),
  atom: Array.from({ length: RING.length / 2 }, (_, frame) =>
    braille(
      [0, 6].flatMap((start) =>
        [0, 1, 2].map((tail) => RING[(frame + start - tail + RING.length) % RING.length]!),
      ),
    ),
  ),
};

/** The dots land as a tick when the work is done. The last frame stays. */
export const DOT_DONE: Record<DotShape, readonly string[]> = {
  bits: landing(ZERO),
  lock: landing(LOCK),
  atom: landing(RING),
};

export const DOT_TICK = braille(TICK);

/** Still drawings in the same three characters, for a result that is not a success. */
export const DOT_CROSS = braille(CROSS);
export const DOT_BANG = braille(BANG);
export const DOT_POINT = braille(POINT);

function landing(from: readonly Point[]): string[] {
  return Array.from({ length: 6 }, (_, frame) => morph(from, TICK, 0.45 + (frame / 5) * 0.55));
}

const LOCK_WORDS =
  /\b(keys?|passwords?|(en|de)crypt\w*|unlock\w*|protect\w*|secret values|sav\w+ .*secrets?)\b/i;
const ATOM_WORDS =
  /\b(auth\w*|connect\w*|session|waiting|fetching|server|updates|looking up|log(ging)? (in|out)|request)\b/i;

/** Picks the drawing from the message. Names in quotes come from the user, so they do not count. */
export function dotShape(message: string): DotShape {
  const words = message.replace(/"[^"]*"/g, "");
  if (LOCK_WORDS.test(words)) return "lock";
  return ATOM_WORDS.test(words) ? "atom" : "bits";
}
