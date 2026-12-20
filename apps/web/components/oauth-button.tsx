"use client";

import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

interface OAuthButtonProps {
  provider: "google" | "github" | "passkey";
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  lastUsed?: boolean;
  children: ReactNode;
}

export function OAuthButton({
  provider: _provider,
  icon,
  onClick,
  disabled,
  busy,
  lastUsed,
  children,
}: OAuthButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy}
      className={cn(
        "relative grid w-full py-3 border-2 border-border bg-background text-foreground font-medium transition-colors hover:bg-muted/50 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground",
      )}
    >
      <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-3">
        {icon}
        {children}
      </span>
      {lastUsed && (
        <span className="col-start-1 row-start-2 mt-1 flex items-center justify-center sm:row-start-1 sm:mt-0 sm:justify-end sm:pr-3">
          <span className="text-[10px] font-mono font-normal px-1.5 py-0.5 bg-foreground text-background">
            last used
          </span>
        </span>
      )}
    </button>
  );
}
