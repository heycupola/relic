import { cn } from "@repo/ui/lib/utils";
import type React from "react";

/** A narrow band of dots between two sections. It parts them without adding much to the length of the page. */
export function SectionGap() {
  return (
    <div aria-hidden="true" className="border-b border-border">
      <div className="site-seam mx-auto h-6 w-full max-w-5xl sm:h-8" />
    </div>
  );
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
