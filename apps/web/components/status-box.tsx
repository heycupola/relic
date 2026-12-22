import { cn } from "@repo/ui/lib/utils";
import { AlertCircle, CheckCircle, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";

const variants = {
  info: { icon: Info, iconClass: "text-foreground/65" },
  warning: { icon: AlertCircle, iconClass: "text-amber-700 dark:text-amber-400" },
  error: { icon: XCircle, iconClass: "text-red-700 dark:text-red-400" },
  success: { icon: CheckCircle, iconClass: "text-ink" },
} as const;

type Variant = keyof typeof variants;

interface StatusBoxProps {
  variant?: Variant;
  children: ReactNode;
  className?: string;
}

export function StatusBox({ variant = "info", children, className }: StatusBoxProps) {
  const { icon: Icon, iconClass } = variants[variant];

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3.5",
        className,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", iconClass)} aria-hidden="true" />
      <div className="min-w-0 text-sm leading-relaxed text-pretty wrap-anywhere text-foreground/75">
        {children}
      </div>
    </div>
  );
}
