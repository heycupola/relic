import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

interface WindowProps {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A desktop window for product scenes. What it shows is product UI, so it stays in English. */
export function Window({ title, children, className }: WindowProps) {
  return (
    <div lang="en-US" dir="ltr" className={cn("window flex flex-col text-start", className)}>
      <div className="relative flex h-10 shrink-0 items-center border-b border-white/[0.07] bg-white/[0.03] px-4">
        <span aria-hidden="true" className="flex gap-2">
          <i className="size-2.5 rounded-full bg-white/18" />
          <i className="size-2.5 rounded-full bg-white/18" />
          <i className="size-2.5 rounded-full bg-white/18" />
        </span>
        {title && (
          <span className="absolute inset-x-20 truncate text-center font-mono text-xs text-white/55">
            {title}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
