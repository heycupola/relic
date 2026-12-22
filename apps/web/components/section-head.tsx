import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { focusRing } from "@/lib/styles";

interface SectionHeadProps {
  title: ReactNode;
  lead?: ReactNode;
  /** Links that belong to the heading. */
  children?: ReactNode;
  className?: string;
}

export function SectionHead({ title, lead, children, className }: SectionHeadProps) {
  return (
    <div
      className={cn("flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}
    >
      <div className="max-w-xl">
        <h2 className="site-heading">{title}</h2>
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
    <Link href={href} className={className}>
      {label}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {label}
    </a>
  );
}
