"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy, Download, Printer, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DotSpinner } from "@/components/dot-spinner";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { localeDirection } from "@/lib/i18n/locales";
import { downloadRecoveryCode, printRecoveryCode } from "@/lib/recovery-code-file";
import { focusRing, primaryButton, rowActionButton, secondaryButton } from "@/lib/styles";

interface RecoveryCodePanelProps {
  code: string;
  /** Stands on the downloaded and printed sheet, so the person knows what the code is for. */
  email: string;
  /** Called once the person says that the code is saved. Save its encrypted copy here. */
  onConfirm: () => Promise<void> | void;
  confirmLabel: string;
  busy?: boolean;
  busyLabel?: string;
  /** Shown above the buttons. The code stays on the page, so the person can try again. */
  error?: ReactNode;
  onCancel?: () => void;
  cancelLabel?: string;
  className?: string;
}

/**
 * Shows a new recovery code, once. It has no heading and is not a dialog: the page or the dialog
 * around it says what the code is for.
 */
export function RecoveryCodePanel({
  code,
  email,
  onConfirm,
  confirmLabel,
  busy = false,
  busyLabel,
  error,
  onCancel,
  cancelLabel,
  className,
}: RecoveryCodePanelProps) {
  const { t, locale } = useI18n();
  const { formatDate } = useFormat();
  const { state: copyState, copy } = useCopyToClipboard();
  const [saved, setSaved] = useState(false);
  const CopyIcon = copyState === "copied" ? Check : copyState === "failed" ? X : Copy;

  const sheet = () => ({
    title: t("recovery.fileTitle"),
    account: email,
    code,
    created: t("recovery.fileCreated", { date: formatDate(Date.now()) }),
    note: t("recovery.fileNote"),
  });

  return (
    <form
      className={cn("ph-no-capture space-y-5", className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (saved && !busy) void onConfirm();
      }}
    >
      <div className="space-y-3">
        <div
          role="group"
          aria-label={t("recovery.code")}
          dir="ltr"
          translate="no"
          className="grid grid-cols-4 gap-x-2 gap-y-3 border border-border bg-muted/40 px-3 py-5 text-center font-mono text-base font-medium tracking-wide text-foreground select-all sm:px-5 sm:text-lg"
        >
          {code.split("-").map((group, index) => (
            <span key={index}>{group}</span>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 *:flex-auto">
          <button type="button" className={rowActionButton} onClick={() => void copy(code)}>
            <CopyIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {t("recovery.copy")}
            <span className="sr-only" aria-live="polite">
              {copyState === "copied" && t("common.copied")}
              {copyState === "failed" && t("common.copyFailed")}
            </span>
          </button>
          <button
            type="button"
            className={rowActionButton}
            onClick={() => downloadRecoveryCode(sheet())}
          >
            <Download className="size-3.5 shrink-0" aria-hidden="true" />
            {t("recovery.download")}
          </button>
          <button
            type="button"
            className={rowActionButton}
            onClick={() => printRecoveryCode(sheet(), locale, localeDirection(locale))}
          >
            <Printer className="size-3.5 shrink-0" aria-hidden="true" />
            {t("recovery.print")}
          </button>
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          disabled={busy}
          className={cn("mt-1 size-4 shrink-0 accent-electric-ink", focusRing)}
        />
        {t("recovery.confirmSaved")}
      </label>

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
        <button
          type="submit"
          disabled={!saved || busy}
          aria-busy={busy}
          className={`inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm ${primaryButton}`}
        >
          {busy && <DotSpinner shape="lock" />}
          {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={`min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {cancelLabel ?? t("common.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
