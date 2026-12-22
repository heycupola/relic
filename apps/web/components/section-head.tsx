import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

interface SectionHeadProps {
  title: ReactNode;
  /** Continues the title in a quieter color. */
  lead?: ReactNode;
  /** Links that belong to the heading. */
  aside?: ReactNode;
  className?: string;
}

export function SectionHead({ title, lead, aside, className }: SectionHeadProps) {
  return (
    <div
      className={cn(
        "site-reveal flex flex-col gap-x-10 gap-y-4 lg:flex-row lg:items-end lg:justify-between",
        className,
      )}
    >
      <div className="site-display max-w-[21em]">
        <h2>{title}</h2>
        {lead && <p className="text-muted-foreground">{lead}</p>}
      </div>
      {aside && <div className="flex shrink-0 flex-wrap gap-x-5 lg:pb-1.5">{aside}</div>}
    </div>
  );
}
