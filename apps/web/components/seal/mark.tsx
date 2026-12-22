import { cn } from "@repo/ui/lib/utils";

const HALF = "transition-transform duration-500 ease-[var(--brand-ease)]";

/** The mark as two halves. Inside a `group`, hovering or focusing the group parts them. */
export function SealMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="8 8 84 84"
      aria-hidden="true"
      className={cn("size-8 shrink-0 overflow-visible", className)}
    >
      <path
        d="M36 90V55A22 22 0 0 1 58 33H88"
        fill="none"
        stroke="var(--brand-ember)"
        strokeWidth="7"
        className="opacity-0 blur-[2px] transition-opacity duration-500 [clip-path:circle(36px_at_50px_50px)] group-hover:opacity-100 group-focus-visible:opacity-100"
      />
      <path
        fill="currentColor"
        d="M36 83.166A36 36 0 1 1 81.733 33H58A22 22 0 0 0 36 55Z"
        className={cn(
          HALF,
          "motion-safe:group-hover:-translate-x-1 motion-safe:group-hover:-translate-y-1",
        )}
      />
      <path
        fill="var(--electric-ink)"
        d="M44 85.496V55A14 14 0 0 1 58 41H84.857A36 36 0 0 1 44 85.496Z"
        className={cn(
          HALF,
          "motion-safe:group-hover:translate-x-1 motion-safe:group-hover:translate-y-1",
        )}
      />
    </svg>
  );
}
