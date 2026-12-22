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
    <section id={id} aria-label={label} className={cn("scroll-mt-20", className)}>
      {children}
    </section>
  );
}
