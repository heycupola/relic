import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

interface SectionWrapperProps {
  children: ReactNode;
  label: string;
  id?: string;
  className?: string;
}

export function SectionWrapper({ children, label, id, className }: SectionWrapperProps) {
  return (
    <section
      id={id}
      aria-label={label}
      className={cn("scroll-mt-16 border-b border-border", className)}
    >
      {children}
    </section>
  );
}

interface RailSectionProps extends SectionWrapperProps {
  title?: ReactNode;
  lead?: ReactNode;
  /** Links or notes that belong to the heading. */
  aside?: ReactNode;
}

/** A section whose heading sits in the rail and whose content fills the rest of the frame. */
export function RailSection({ title, lead, aside, children, ...section }: RailSectionProps) {
  return (
    <SectionWrapper {...section}>
      <div className="site-frame site-rail">
        <div className="site-cell pt-10 pb-7 lg:py-12">
          <div className="site-reveal lg:sticky lg:top-28">
            <h2 className="site-heading">{title ?? section.label}</h2>
            {lead && (
              <p className="mt-3 max-w-md text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
                {lead}
              </p>
            )}
            {aside && <div className="mt-4 flex flex-wrap gap-x-5 lg:flex-col">{aside}</div>}
          </div>
        </div>
        <div className="max-lg:border-t max-lg:border-border">{children}</div>
      </div>
    </SectionWrapper>
  );
}
