import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

interface FrameProps {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Set when the words inside come from the catalogs, so they follow the page language. */
  localized?: boolean;
}

/** A window for product scenes. A screenshot-like scene stays in English. */
export function Frame({ title, children, className, localized = false }: FrameProps) {
  return (
    <div
      {...(!localized && { lang: "en-US", dir: "ltr" })}
      className={cn(
        "flex min-w-0 flex-col border border-foreground/15 bg-background text-start",
        className,
      )}
    >
      {title && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-b border-border px-4 font-mono text-xs text-foreground/60">
          <span aria-hidden="true" className="size-1.5 bg-electric-ink" />
          <span dir="ltr" className="truncate">
            {title}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}
