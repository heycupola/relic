import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { focusRing } from "@/lib/styles";
import { LocaleLink } from "./locale-link";

interface SectionHeadProps {
  title: ReactNode;
  lead?: ReactNode;
  /** Links that belong to the heading. */
  children?: ReactNode;
  className?: string;
}

/** The heading band that opens a section. Its space above and below is the same in every section. */
export function SectionHead({ title, lead, children, className }: SectionHeadProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-7 sm:py-9",
        className,
      )}
    >
      <div className="max-w-xl min-w-0">
        <h2 className="site-heading text-balance">{title}</h2>
        {lead && (
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
            {lead}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  const className = `inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`;
  const label = (
    <>
      {children} <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
    </>
  );
  return href.startsWith("/") ? (
    <LocaleLink href={href} className={className}>
      {label}
    </LocaleLink>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {label}
    </a>
  );
}
