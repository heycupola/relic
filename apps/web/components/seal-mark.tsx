import { cn } from "@repo/ui/lib/utils";

// The two-tone sets from docs/brand.md, named after the ground they sit on. For large graphics only.
const TONES = {
  light: "text-[var(--violet-200)] [--inner:var(--violet-500)]",
  dark: "text-[var(--violet-800)] [--inner:var(--violet-500)]",
  violet: "text-[var(--violet-600)] [--inner:var(--violet-50)]",
  /** Light or dark, following the theme. */
  page: "text-[var(--violet-200)] [--inner:var(--violet-500)] dark:text-[var(--violet-800)]",
};

interface SealMarkProps {
  className?: string;
  tone?: keyof typeof TONES;
  /** Holds the halves apart, for example while a vault unlocks. */
  parted?: boolean;
}

/** The mark as two halves. Inside a `group`, hovering the group parts them along the seam. */
export function SealMark({ className, tone, parted = false }: SealMarkProps) {
  return (
    <svg
      viewBox="14 14 72 72"
      fill="currentColor"
      aria-hidden="true"
      data-parted={parted || undefined}
      className={cn("group/seal size-8 shrink-0 overflow-visible", tone && TONES[tone], className)}
    >
      {HALVES.map(({ d, fill, shift }) => (
        <path
          key={d}
          d={d}
          fill={fill}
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
    fill: "var(--inner, currentColor)",
    d: "M44 85.496V55A14 14 0 0 1 58 41H84.857A36 36 0 0 1 44 85.496Z",
    shift:
      "motion-safe:group-hover:translate-x-[3px] motion-safe:group-hover:translate-y-[3px] group-data-parted/seal:translate-x-[3px] group-data-parted/seal:translate-y-[3px]",
  },
];
