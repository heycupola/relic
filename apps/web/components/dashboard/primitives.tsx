"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Copy, type LucideIcon, X } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

/** Scrollbar styling shared by the scrollable lists on the dashboard. */
export const thinScrollbar =
  "[&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-foreground/15 [&::-webkit-scrollbar-thumb]:hover:bg-foreground/30";

export const dashboardInput = `w-full min-w-0 border border-foreground/20 bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground transition-colors enabled:hover:border-foreground/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-red-600 sm:text-sm ${focusRing}`;

export const credentialRow =
  "flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-muted/30 focus-within:bg-muted/30 sm:flex-row sm:items-center sm:gap-4 sm:px-6";

export const tone = {
  success: "text-green-700 dark:text-green-400",
  info: "text-ink",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-red-700 dark:text-red-400",
  accent: "text-ink",
  muted: "text-muted-foreground",
} as const;

export type Tone = keyof typeof tone;

/** A small tinted tag for an exception, e.g. "expired". */
export function StatusLabel({ status, toneName }: { status: string; toneName: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center bg-current/10 px-1.5 text-xs leading-5",
        tone[toneName],
      )}
    >
      {status}
    </span>
  );
}

const PLAN_LABELS: Record<string, MessageKey> = {
  Free: "common.free",
  Pro: "dashboard.plan.pro",
  "Pro trial": "dashboard.plan.trial",
  "No plan": "dashboard.plan.none",
};

/** The person has this plan through an organization. */
export function isMemberPlan(planName: string | undefined): boolean {
  return planName === "Team" || planName === "Enterprise";
}

/** `planName` is the backend's English name of the plan. */
export function usePlanLabel(hasPro: boolean, planName?: string): string {
  const { t } = useI18n();
  if (planName && isMemberPlan(planName)) return planName;
  return t(PLAN_LABELS[planName ?? ""] ?? (hasPro ? "dashboard.plan.pro" : "common.free"));
}

interface PlanBadgeProps {
  hasPro: boolean;
  planName?: string;
  className?: string;
}

export function PlanBadge({ hasPro, planName, className }: PlanBadgeProps) {
  const label = usePlanLabel(hasPro, planName);

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center px-1.5 text-xs leading-5 font-normal tracking-normal",
        hasPro || isMemberPlan(planName)
          ? "bg-electric-ink/10 text-ink"
          : "bg-muted text-foreground/70",
        className,
      )}
    >
      {label}
    </span>
  );
}

interface DashboardCardProps {
  title: ReactNode;
  heading?: "h2" | "h3";
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}

export function DashboardCard({
  title,
  heading: Heading = "h2",
  description,
  action,
  footer,
  children,
  className,
  bodyClassName,
  id,
}: DashboardCardProps) {
  const fallbackId = useId();
  const headingId = id ?? fallbackId;

  return (
    <section
      aria-labelledby={headingId}
      className={cn("bg-background flex min-w-0 flex-col overflow-hidden", className)}
    >
      {/* Cards stand side by side, so a title without a button is as tall as one with it. */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-border px-5 py-3 sm:px-6 min-h-[4.25rem]">
        <Heading id={headingId} className="text-lg font-medium tracking-tight text-foreground">
          {title}
        </Heading>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        {description && (
          <p className="w-full text-sm leading-relaxed text-pretty text-foreground/65">
            {description}
          </p>
        )}
      </header>
      <div className={cn("min-w-0 flex-1 p-5 sm:p-6", bodyClassName)}>{children}</div>
      {footer && (
        <footer className="border-t border-border bg-muted/20 px-5 py-2.5 text-[13px] leading-5 text-foreground/65 sm:px-6">
          {footer}
        </footer>
      )}
    </section>
  );
}

/** The part of the account settings that other pages link to. */
export const RECOVERY_SECTION_ID = "recovery";

export function SettingsSection({
  title,
  children,
  className,
  id,
}: Pick<DashboardCardProps, "title" | "children" | "className" | "id">) {
  const fallbackId = useId();
  const headingId = id ?? fallbackId;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "bg-background grid gap-4 px-5 py-6 sm:px-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8 md:py-8",
        className,
      )}
    >
      <h2 id={headingId} className="text-lg font-medium tracking-tight">
        {title}
      </h2>
      <div className="min-w-0 space-y-3 text-sm leading-relaxed text-foreground/70">{children}</div>
    </section>
  );
}

export function ListSkeleton({ label, rows }: { label: string; rows: number }) {
  const { t } = useI18n();

  return (
    <div aria-busy="true" role="status">
      <span className="sr-only">{t("dashboard.section.loading", { label })}</span>
      <div aria-hidden="true" className="divide-y divide-border motion-safe:animate-pulse">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="flex min-h-[4.25rem] items-center justify-between gap-4 px-5 sm:px-6"
          >
            <div className="flex-1 space-y-2">
              <div className="h-3 w-1/3 bg-muted" />
              <div className="h-2.5 w-2/3 bg-muted" />
            </div>
            <div className="h-3 w-12 bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton({
  label,
  rows = 3,
  className,
}: {
  label: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 overflow-hidden bg-background", className)}>
      <div
        aria-hidden="true"
        className="flex min-h-[4.25rem] items-center border-b border-border px-5 sm:px-6"
      >
        <div className="h-4 w-32 bg-muted motion-safe:animate-pulse" />
      </div>
      <ListSkeleton label={label} rows={rows} />
    </div>
  );
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, children, action }: EmptyStateProps) {
  return (
    <div className="flex min-w-0 flex-col items-center py-6 text-center">
      <Icon className="mb-3 size-5 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium text-balance wrap-anywhere text-foreground">{title}</p>
      {children && (
        <div className="mt-1 max-w-sm text-sm leading-relaxed text-pretty text-foreground/65">
          {children}
        </div>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

interface CopyButtonProps {
  value: string;
  label: string;
  className?: string;
  children?: ReactNode;
}

/** Icon button (or labelled button when `children` is set) that copies `value`. */
export function CopyButton({ value, label, className, children }: CopyButtonProps) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();
  const Icon = state === "copied" ? Check : state === "failed" ? X : Copy;

  return (
    <button
      type="button"
      onClick={() => void copy(value)}
      aria-label={label}
      title={state === "failed" ? t("common.copyFailed") : label}
      className={cn(
        "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
        focusRing,
        className,
      )}
    >
      {children}
      <Icon
        className={cn(
          "size-3.5",
          state === "copied" && tone.success,
          state === "failed" && tone.danger,
        )}
        aria-hidden="true"
      />
      <span className="sr-only" aria-live="polite">
        {state === "copied" && t("common.copied")}
        {state === "failed" && t("common.copyFailed")}
      </span>
    </button>
  );
}

/** A copyable `$ command` line in the style of the install widget. */
export function CommandLine({ command, className }: { command: string; className?: string }) {
  const { t } = useI18n();

  return (
    <div
      dir="ltr"
      className={cn(
        "flex items-center gap-2 border border-border bg-muted/50 py-1 pe-1 ps-3 font-mono text-[13px] transition-colors focus-within:border-foreground/35 hover:border-foreground/35",
        className,
      )}
    >
      <span className="select-none text-ink" aria-hidden="true">
        $
      </span>
      <code className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere text-foreground">
        {command}
      </code>
      <CopyButton
        value={command}
        label={t("dashboard.commands.copy", { command })}
        className="p-1"
      />
    </div>
  );
}

interface MeterProps {
  label: string;
  used: number;
  limit: number;
  /** Shown instead of `used / limit`, e.g. "Unlimited". */
  valueLabel?: string;
}

export function Meter({ label, used, limit, valueLabel }: MeterProps) {
  const percent = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const isOver = limit > 0 && used > limit;
  const isFull = limit > 0 && used >= limit;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-foreground/75">{label}</span>
        <span
          dir={valueLabel == null ? "ltr" : undefined}
          className={cn(
            "text-xs tabular-nums",
            isOver ? tone.warning : isFull ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {valueLabel ?? `${used} / ${limit}`}
        </span>
      </div>
      <div
        className="h-1 w-full bg-border"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
      >
        <div
          className={cn(
            "h-full motion-safe:transition-[width] motion-safe:duration-300",
            isOver ? "bg-amber-500" : "bg-electric-ink",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

interface SegmentedTabsProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  /** `count` stands after the label, set as a number: how many rows there are, or a saving. */
  options: ReadonlyArray<{ value: T; label: string; count?: number | string }>;
}

/** The strip that holds `SegmentedTabs`. The first label starts on the same line as the rows below. */
export const tabStrip = "border-b border-border px-2 py-2 sm:px-3";

/** Compact filter tabs used above dashboard lists. */
export function SegmentedTabs<T extends string>({
  label,
  value,
  onChange,
  options,
}: SegmentedTabsProps<T>) {
  const groupName = useId();

  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "relative inline-flex min-h-9 cursor-pointer items-center gap-1.5 px-3 text-[13px] font-medium transition-colors",
              selected
                ? "bg-electric-ink/10 text-ink"
                : "text-foreground/65 hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={selected}
              onChange={() => onChange(option.value)}
              className={`absolute inset-0 size-full cursor-pointer appearance-none ${focusRing}`}
            />
            {option.label}
            {option.count !== undefined && (
              <span className="text-xs font-normal tabular-nums">{option.count}</span>
            )}
          </label>
        );
      })}
    </div>
  );
}
