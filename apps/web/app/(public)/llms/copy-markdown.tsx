"use client";

import { Check, Copy } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useI18n } from "@/lib/i18n";
import { primaryButton } from "@/lib/styles";

export function CopyMarkdown({ text }: { text: string }) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();
  return (
    <button
      type="button"
      onClick={() => copy(text)}
      className={`inline-flex min-h-11 min-w-36 items-center justify-center gap-2 px-3 ${primaryButton}`}
    >
      {state === "copied" ? (
        <Check className="size-4" aria-hidden="true" />
      ) : (
        <Copy className="size-4" aria-hidden="true" />
      )}
      <span aria-live="polite">
        {state === "copied"
          ? t("common.copied")
          : state === "failed"
            ? t("common.copyFailed")
            : t("editorial.copyMarkdown")}
      </span>
    </button>
  );
}
