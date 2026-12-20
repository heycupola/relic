"use client";

import { Check, Copy } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { focusRing } from "@/lib/styles";

export function CopyMarkdown({ text }: { text: string }) {
  const { state, copy } = useCopyToClipboard();
  return (
    <button
      type="button"
      onClick={() => copy(text)}
      className={`inline-flex min-h-10 items-center gap-2 py-1 text-foreground/70 transition-colors hover:text-foreground ${focusRing}`}
    >
      {state === "copied" ? (
        <Check className="size-4 text-ink" aria-hidden="true" />
      ) : (
        <Copy className="size-4" aria-hidden="true" />
      )}
      <span aria-live="polite">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy Markdown"}
      </span>
    </button>
  );
}
