"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy } from "lucide-react";
import { type CopyState, useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";

interface CopyCommandProps {
  command: string;
  label?: string;
  compact?: boolean;
  /** Shows a button with a word on it in place of the icon. */
  prominent?: boolean;
}

interface CopyButtonProps {
  state: CopyState;
  /** The word on the button. */
  children: string;
  /** What a screen reader says, when the word alone is not enough. */
  label?: string;
  onClick: () => void;
}

/** A copy button that says what it does. It keeps its width when its word changes. */
export function CopyButton({ state, children, label, onClick }: CopyButtonProps) {
  const { t } = useI18n();
  const copied = state === "copied";
  const Icon = copied ? Check : Copy;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn("inline-flex min-h-11 shrink-0 items-center gap-2 px-4 text-sm", primaryButton)}
    >
      <Icon className="size-4" aria-hidden="true" />
      <span className="grid text-start">
        <span className={cn("col-start-1 row-start-1", copied && "invisible")}>{children}</span>
        <span aria-hidden="true" className={cn("col-start-1 row-start-1", !copied && "invisible")}>
          {t("common.copied")}
        </span>
      </span>
    </button>
  );
}

export function CopyCommand({
  command,
  label,
  compact = false,
  prominent = false,
}: CopyCommandProps) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();
  const copyLabel = label ?? t("common.copyCommand", { command });

  return (
    <div className="@container min-w-0">
      <div
        className={cn(
          "flex items-center gap-2 border bg-muted/30",
          prominent ? "border-foreground/20" : "border-border",
          compact ? "py-1 ps-3 pe-1" : "py-2 ps-3 pe-1 sm:ps-4 sm:pe-2",
          prominent && "sm:pe-1.5",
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
        {prominent ? (
          <CopyButton state={state} label={copyLabel} onClick={() => copy(command)}>
            {t("common.copy")}
          </CopyButton>
        ) : (
          <button
            type="button"
            onClick={() => copy(command)}
            aria-label={copyLabel}
            title={copyLabel}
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
        )}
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
