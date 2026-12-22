"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

interface CopyCommandProps {
  command: string;
  label?: string;
  compact?: boolean;
}

export function CopyCommand({ command, label, compact = false }: CopyCommandProps) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();
  const copyLabel = label ?? t("common.copyCommand", { command });

  return (
    <div className="@container min-w-0">
      <div
        className={cn(
          "flex items-center gap-2 rounded-xl bg-card/70 shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_var(--border)] backdrop-blur-md dark:bg-white/[0.06] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),inset_0_0_0_1px_rgb(255_255_255/0.08)]",
          compact ? "py-1 ps-3 pe-1" : "py-2 ps-3 pe-1 sm:ps-4 sm:pe-2",
        )}
      >
        <code
          lang="en-US"
          dir="ltr"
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
          aria-label={copyLabel}
          title={copyLabel}
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-lg text-foreground/65 transition-colors hover:bg-muted hover:text-foreground",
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
        {state === "copied" && t("common.copiedCommand")}
        {state === "failed" && t("common.copyManually")}
      </output>
    </div>
  );
}
