"use client";

import { Check, Link2 } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useI18n } from "@/lib/i18n";
import { rowActionButton } from "@/lib/styles";

export function CopyLinkButton({ url }: { url: string }) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();

  return (
    <button type="button" onClick={() => copy(url)} className={rowActionButton}>
      {state === "copied" ? (
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span aria-live="polite">
        {state === "copied"
          ? t("editorial.linkCopied")
          : state === "failed"
            ? t("common.copyFailed")
            : t("editorial.copyLink")}
      </span>
    </button>
  );
}
