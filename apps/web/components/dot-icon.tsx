import { cn } from "@repo/ui/lib/utils";

/** 11 × 11 drawings in the halftone of the lock. `#` is full, `+` is half, `.` is empty. */
const ICONS = {
  terminal: [
    "###########",
    "#.........#",
    "#.#.......#",
    "#..#......#",
    "#...#.....#",
    "#..#......#",
    "#.#..+++..#",
    "#.........#",
    "###########",
    "...........",
    "...+++++...",
  ],
  editor: [
    "...........",
    "...#...#...",
    "..#.....#..",
    ".#...+...#.",
    "#....+....#",
    "#...+.....#",
    ".#..+....#.",
    "..#.....#..",
    "...#...#...",
    "...........",
    "...........",
  ],
  vault: [
    "...#####...",
    "..#.....#..",
    "..#.....#..",
    "###########",
    "#+++++++++#",
    "#+++...+++#",
    "#+++...+++#",
    "#++++.++++#",
    "#++++.++++#",
    "#+++++++++#",
    "###########",
  ],
  extension: [
    "....###....",
    "....#+#....",
    "#######....",
    "#+++++#....",
    "#+++++###..",
    "#+++++++#..",
    "#+++++###..",
    "#+++++#....",
    "#######....",
    "...........",
    "...........",
  ],
  menubar: [
    "###########",
    "#......#.##",
    "###########",
    "....#.....#",
    "....#+++++#",
    "....#.....#",
    "....#+++++#",
    "....#.....#",
    "....#######",
    "...........",
    "...........",
  ],
} as const;

export type DotIconName = keyof typeof ICONS;

export function DotIcon({ name, className }: { name: DotIconName; className?: string }) {
  return (
    <svg viewBox="0 0 44 44" aria-hidden="true" className={cn("size-11 text-ink", className)}>
      {ICONS[name].flatMap((row, y) =>
        [...row].map((dot, x) =>
          dot === "." ? null : (
            <circle
              key={`${x}-${y}`}
              cx={x * 4 + 2}
              cy={y * 4 + 2}
              r={dot === "#" ? 1.5 : 0.8}
              fill="currentColor"
              className="motion-safe:transition-[r] motion-safe:duration-300 motion-safe:group-hover:[r:1.8px]"
              style={{ transitionDelay: `${(x + y) * 14}ms` }}
            />
          ),
        ),
      )}
    </svg>
  );
}
