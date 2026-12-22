"use client";

import { cn } from "@repo/ui/lib/utils";
import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { secondaryButton } from "@/lib/styles";

const pendingLabels = {
  google: "account.login.connectingGoogle",
  github: "account.login.connectingGithub",
  passkey: "account.passkey.waiting",
  sso: "account.login.connectingSso",
} as const;

interface OAuthButtonProps {
  provider: keyof typeof pendingLabels;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  lastUsed?: boolean;
  children: ReactNode;
}

export function OAuthButton({
  provider,
  icon,
  onClick,
  disabled,
  busy,
  lastUsed,
  children,
}: OAuthButtonProps) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy}
      className={cn(
        secondaryButton,
        "flex min-h-12 w-full items-center gap-2.5 px-3 py-3 text-start text-sm font-medium wrap-anywhere sm:gap-3 sm:px-4",
        busy && "disabled:cursor-wait disabled:opacity-100",
      )}
    >
      <span className="grid size-5 shrink-0 place-items-center">
        {busy ? (
          <LoaderCircle className="size-5 text-ink motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          icon
        )}
      </span>
      <span className="min-w-0 flex-1">{busy ? t(pendingLabels[provider]) : children}</span>
      {lastUsed && !busy && (
        <span className="max-w-[40%] shrink-0 text-end font-mono text-xs font-normal text-ink">
          {t("account.login.lastUsed")}
        </span>
      )}
    </button>
  );
}
