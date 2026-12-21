"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { focusRing } from "@/lib/styles";

interface CopyCommandProps {
  command: string;
  label?: string;
  compact?: boolean;
}

export function CopyCommand({
  command,
  label = `Copy "${command}"`,
  compact = false,
}: CopyCommandProps) {
  const { state, copy } = useCopyToClipboard();

  return (
    <div className="@container min-w-0">
      <div
        className={cn(
          "flex items-center gap-2 border border-border bg-muted/30",
          compact ? "py-1 ps-3 pe-1" : "py-2 ps-3 pe-1 sm:ps-4 sm:pe-2",
        )}
      >
        <code
          className={cn(
            "min-w-0 flex-1 overflow-x-auto py-2.5 font-mono text-xs leading-5 whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            !compact && "@lg:text-sm",
          )}
        >
          <span aria-hidden="true" className="me-3 select-none text-ink">
            $
          </span>
          {command}
        </code>
        <button
          type="button"
          onClick={() => copy(command)}
          aria-label={label}
          title={label}
          className={cn(
            "grid size-11 shrink-0 place-items-center text-foreground/65 transition-colors hover:bg-muted hover:text-foreground",
            focusRing,
          )}
        >
          {state === "copied" ? (
            <Check className="size-4 text-ink" aria-hidden="true" />
          ) : (
            <Copy className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
      <output
        aria-live="polite"
        className={
          state === "failed" ? "mt-2 block text-xs text-red-700 dark:text-red-400" : "sr-only"
        }
      >
        {state === "copied" && "Command copied"}
        {state === "failed" && "Couldn’t copy. Select the command and copy it manually."}
      </output>
    </div>
  );
}
