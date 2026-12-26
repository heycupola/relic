"use client";

import { Check, Copy } from "lucide-react";
import type React from "react";
import { useRef } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

const LANGUAGE_LABELS: Record<string, string> = {
  bash: "Terminal",
  sh: "Terminal",
  shell: "Terminal",
  zsh: "Terminal",
  console: "Terminal",
  text: "Output",
  txt: "Output",
  json: "JSON",
  jsonc: "JSON",
  ts: "TypeScript",
  typescript: "TypeScript",
  js: "JavaScript",
  javascript: "JavaScript",
  tsx: "TSX",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  rust: "Rust",
  rs: "Rust",
  python: "Python",
  py: "Python",
  go: "Go",
  diff: "Diff",
  env: ".env",
  dotenv: ".env",
};

const captionLabels = new Map<string, MessageKey>([
  ["Terminal", "editorial.terminal"],
  ["Output", "editorial.output"],
  ["Diff", "editorial.diff"],
  ["Code", "editorial.code"],
]);

interface CodeBlockProps {
  language?: string;
  label?: string;
  wrap?: boolean;
  /** Called when the reader presses the copy button. */
  onCopy?: () => void;
  children: React.ReactNode;
}

export function CodeBlock({ language, label, wrap, onCopy, children }: CodeBlockProps) {
  const { locale, t } = useI18n();
  const preRef = useRef<HTMLPreElement>(null);
  const { state, copy } = useCopyToClipboard();
  const caption = label ?? (language ? (LANGUAGE_LABELS[language] ?? language) : "Code");
  const captionId = captionLabels.get(caption);

  return (
    <div className="code-block overflow-hidden border border-border bg-muted/25">
      <div
        lang={locale}
        dir="auto"
        className="flex items-center justify-between gap-3 border-b border-border bg-background/60 py-1 ps-4 pe-1"
      >
        <bdi className="font-mono text-xs text-ink wrap-anywhere">
          {captionId ? t(captionId) : caption}
        </bdi>
        <button
          type="button"
          onClick={() => {
            onCopy?.();
            void copy(preRef.current?.textContent?.trimEnd() ?? "");
          }}
          aria-label={
            state === "copied"
              ? t("editorial.copiedToClipboard")
              : state === "failed"
                ? t("common.copyFailed")
                : t("editorial.copyCode")
          }
          className={`inline-flex min-h-11 items-center gap-1.5 px-3 text-[13px] text-foreground/65 transition-colors hover:bg-muted/60 hover:text-foreground ${focusRing}`}
        >
          {state === "copied" ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span aria-live="polite">
            {state === "copied"
              ? t("common.copied")
              : state === "failed"
                ? t("common.copyFailed")
                : t("common.copy")}
          </span>
        </button>
      </div>
      <pre
        ref={preRef}
        dir="ltr"
        className={`overflow-x-auto px-4 py-4 font-mono text-[13px] leading-relaxed text-foreground sm:text-sm ${wrap ? "whitespace-pre-wrap wrap-anywhere" : ""}`}
      >
        {children}
      </pre>
    </div>
  );
}
