import { cn } from "@repo/ui/lib/utils";

const HALF = "transition-transform duration-600 ease-[var(--ease-settle)]";

/** The mark as two halves. Inside a `group`, hovering the group parts them along the seam. */
export function SealMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="14 14 72 72"
      fill="currentColor"
      aria-hidden="true"
      className={cn("size-8 shrink-0 overflow-visible", className)}
    >
      <path
        d="M36 83.166A36 36 0 1 1 81.733 33H58A22 22 0 0 0 36 55Z"
        className={cn(
          HALF,
          "motion-safe:group-hover:-translate-x-[3px] motion-safe:group-hover:-translate-y-[3px]",
        )}
      />
      <path
        d="M44 85.496V55A14 14 0 0 1 58 41H84.857A36 36 0 0 1 44 85.496Z"
        className={cn(
          HALF,
          "motion-safe:group-hover:translate-x-[3px] motion-safe:group-hover:translate-y-[3px]",
        )}
      />
    </svg>
  );
}
