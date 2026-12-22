import { cn } from "@repo/ui/lib/utils";

interface SealMarkProps {
  className?: string;
  /** Holds the halves apart, for example while a vault unlocks. */
  parted?: boolean;
}

/** The mark as two halves. Inside a `group`, hovering the group parts them along the seam. */
export function SealMark({ className, parted = false }: SealMarkProps) {
  return (
    <svg
      viewBox="14 14 72 72"
      fill="currentColor"
      aria-hidden="true"
      data-parted={parted || undefined}
      className={cn("group/seal size-8 shrink-0 overflow-visible", className)}
    >
      {HALVES.map(({ d, shift }) => (
        <path
          key={d}
          d={d}
          className={cn("transition-transform duration-600 ease-[var(--ease-settle)]", shift)}
        />
      ))}
    </svg>
  );
}

const HALVES = [
  {
    d: "M36 83.166A36 36 0 1 1 81.733 33H58A22 22 0 0 0 36 55Z",
    shift:
      "motion-safe:group-hover:-translate-x-[3px] motion-safe:group-hover:-translate-y-[3px] group-data-parted/seal:-translate-x-[3px] group-data-parted/seal:-translate-y-[3px]",
  },
  {
    d: "M44 85.496V55A14 14 0 0 1 58 41H84.857A36 36 0 0 1 44 85.496Z",
    shift:
      "motion-safe:group-hover:translate-x-[3px] motion-safe:group-hover:translate-y-[3px] group-data-parted/seal:translate-x-[3px] group-data-parted/seal:translate-y-[3px]",
  },
];
