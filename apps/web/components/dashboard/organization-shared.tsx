"use client";

import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";
import { dashboardInput } from "@/components/dashboard/primitives";
import { type MessageKey, useI18n } from "@/lib/i18n";

export const inputClass = cn(dashboardInput, "min-h-11");
const labelClass = "block text-xs text-muted-foreground";

export function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (typeof data === "string") {
      try {
        const parsed = JSON.parse(data) as { message?: unknown };
        if (typeof parsed.message === "string" && parsed.message) return parsed.message;
      } catch {
        // Fall through to the Error message.
      }
    } else if (data && typeof data === "object" && "message" in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
    if (error instanceof Error && error.message) return error.message;
  }
  return fallback;
}

export const ROLES: Record<string, MessageKey> = {
  owner: "team.owner",
  admin: "org.roleAdmin",
  member: "org.roleMember",
};

export function RoleBadge({ role }: { role: string }) {
  const { t } = useI18n();
  const label = ROLES[role];

  return (
    <span className="inline-flex shrink-0 items-center bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground/70">
      {label ? t(label) : role}
    </span>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className="text-[13px] leading-5 text-muted-foreground text-pretty">{hint}</p>}
    </div>
  );
}
