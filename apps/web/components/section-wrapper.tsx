import { cn } from "@repo/ui/lib/utils";
import type React from "react";

/** A narrow band of dots between two sections, from one edge of the window to the other. */
export function SectionGap() {
  // The line below is not part of the height, so three rows of dots fit with the same space above and below.
  return <div aria-hidden="true" className="site-seam box-content h-6 border-b border-border" />;
}

interface SectionWrapperProps {
  children: React.ReactNode;
  label: string;
  id?: string;
  className?: string;
  showStripes?: boolean;
}

export function SectionWrapper({
  children,
  label,
  id,
  className,
  showStripes = false,
}: SectionWrapperProps) {
  return (
    <section id={id} aria-label={label} className={cn("relative scroll-mt-20", className)}>
      {showStripes && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.02]"
          style={{
            backgroundImage:
              "repeating-linear-gradient(135deg, currentColor 0px, currentColor 1px, transparent 1px, transparent 12px)",
          }}
        />
      )}
      <div className="relative border-b border-border">{children}</div>
    </section>
  );
}
