import { cn } from "@repo/ui/lib/utils";
import type React from "react";

/** Empty space between two sections. The lines of the container run through it and hold the page together. */
export function SectionGap() {
  return <div aria-hidden="true" className="h-16 border-b border-border sm:h-24 lg:h-32" />;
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
