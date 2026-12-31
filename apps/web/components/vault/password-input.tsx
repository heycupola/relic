"use client";

import { cn } from "@repo/ui/lib/utils";
import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { dashboardInput } from "@/components/dashboard/primitives";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

interface PasswordInputProps extends Omit<ComponentProps<"input">, "type"> {
  /** Lets a form show and hide more than one field at once. */
  shown?: boolean;
  onShownChange?: (shown: boolean) => void;
}

export function PasswordInput({ shown, onShownChange, className, ...input }: PasswordInputProps) {
  const { t } = useI18n();
  const [ownShown, setOwnShown] = useState(false);
  const visible = shown ?? ownShown;

  return (
    <div className="relative">
      <input
        type={visible ? "text" : "password"}
        autoCapitalize="off"
        spellCheck={false}
        className={cn(dashboardInput, "min-h-11 pe-11", className)}
        {...input}
      />
      <button
        type="button"
        onClick={() => (onShownChange ?? setOwnShown)(!visible)}
        aria-label={t(visible ? "vault.hidePassword" : "vault.showPassword")}
        aria-pressed={visible}
        className={`absolute inset-y-0 end-0 grid w-11 place-items-center text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
      >
        {visible ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
