import { DOT_BOX, DOT_FRAMES, DOT_LEVELS, type DotShape, dotStrip } from "@repo/ui/lib/dot-frames";
import { cn } from "@repo/ui/lib/utils";
import styles from "./dot-spinner.module.css";

interface DotSpinnerProps {
  shape?: DotShape;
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
        viewBox={`0 0 ${DOT_BOX * DOT_FRAMES} ${DOT_BOX}`}
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        className={styles.strip}
      >
        {dotStrip(shape).map((path, level) => (
          <path
            key={DOT_LEVELS[level]!.size}
            d={path}
            strokeWidth={DOT_LEVELS[level]!.size}
            opacity={DOT_LEVELS[level]!.opacity}
          />
        ))}
      </svg>
    </span>
  );
}
