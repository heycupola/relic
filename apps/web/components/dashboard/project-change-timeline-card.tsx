"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useQuery } from "convex/react";
import { History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Select } from "@/components/select";
import { formatDateTime } from "@/lib/format";
import { focusRing } from "@/lib/styles";
import { DashboardCard, EmptyState, type Tone, thinScrollbar, tone } from "./primitives";

export interface ActivityEnvironment {
  id: string;
  name: string;
  slug: string;
}

type TimelineStatus = "unchanged" | "changed" | "removed" | "added" | "renamed" | "unavailable";

const STATUS_META: Record<TimelineStatus, { label: string; tone: Tone }> = {
  changed: { label: "changed", tone: "warning" },
  removed: { label: "removed", tone: "danger" },
  renamed: { label: "renamed", tone: "info" },
  added: { label: "added", tone: "success" },
  unavailable: { label: "unavailable", tone: "muted" },
  unchanged: { label: "unchanged", tone: "muted" },
};

const CHANGE_LABELS: Record<string, string> = {
  value: "value",
  scope: "scope",
  valueType: "type",
};

function toDateTimeLocal(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const PRESETS = [
  { label: "Now", offsetMs: 0 },
  { label: "1h ago", offsetMs: 60 * 60 * 1000 },
  { label: "24h ago", offsetMs: 24 * 60 * 60 * 1000 },
  { label: "7d ago", offsetMs: 7 * 24 * 60 * 60 * 1000 },
] as const;

export function ProjectChangeTimelineCard({
  projectId,
  environments,
  serverTime,
  enabled,
}: {
  projectId: Id<"project">;
  environments: ActivityEnvironment[];
  serverTime: number;
  enabled: boolean;
}) {
  const [environmentName, setEnvironmentName] = useState(environments[0]?.name ?? "");
  const [at, setAt] = useState(serverTime);

  useEffect(() => {
    if (environments.length === 0) {
      setEnvironmentName("");
      return;
    }
    if (!environments.some((environment) => environment.name === environmentName)) {
      setEnvironmentName(environments[0]!.name);
    }
  }, [environments, environmentName]);

  useEffect(() => {
    setAt((current) => (current > serverTime ? serverTime : current));
  }, [serverTime]);

  const inPast = Number.isFinite(at) && at > 0 && at <= serverTime;
  const plan = useQuery(
    api.timeline.getTimelinePlan,
    enabled && environmentName && inPast ? { projectId, environmentName, at } : "skip",
  );

  const items = useMemo(
    () => (plan ? plan.items.filter((item) => item.status !== "unchanged") : []),
    [plan],
  );
  const unchangedCount = plan ? plan.items.length - items.length : 0;

  return (
    <DashboardCard
      title="Change timeline"
      description="Reconstruct an environment's secret metadata at a point in time. Names, versions, and change types only — never values."
      bodyClassName="p-0 sm:p-0"
    >
      {environments.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState icon={History} title="No environments yet">
            Create an environment to review its metadata-only change history.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="space-y-3 border-b border-border px-4 py-3 sm:px-5">
            <div className="grid grid-cols-1 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-muted-foreground">Environment</span>
                <Select
                  value={environmentName}
                  onChange={setEnvironmentName}
                  options={environments.map((environment) => ({
                    value: environment.name,
                    label: environment.name,
                  }))}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-muted-foreground">Point in time</span>
                <input
                  type="datetime-local"
                  value={toDateTimeLocal(at)}
                  max={toDateTimeLocal(serverTime)}
                  onChange={(event) => {
                    const next = new Date(event.target.value).getTime();
                    if (Number.isFinite(next)) setAt(next);
                  }}
                  className="w-full border border-border bg-background p-2.5 text-sm text-foreground transition-colors hover:border-foreground focus:border-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setAt(Math.max(0, serverTime - preset.offsetMs))}
                  className={cn(
                    "border border-border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-foreground hover:text-foreground",
                    focusRing,
                  )}
                >
                  {preset.label}
                </button>
              ))}
              {!inPast && (
                <span className="text-[11px] text-muted-foreground">
                  Choose a time in the past.
                </span>
              )}
            </div>
          </div>

          {plan === undefined ? (
            <div
              className="space-y-2.5 p-4 animate-pulse motion-reduce:animate-none sm:p-5"
              aria-busy="true"
            >
              <span className="sr-only">Loading change timeline…</span>
              <div className="h-4 w-40 bg-muted" />
              <div className="h-10 w-full bg-muted/70" />
              <div className="h-10 w-full bg-muted/70" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-[11px] text-muted-foreground sm:px-5">
                <span className="font-mono tabular-nums">{formatDateTime(plan.at)}</span>
                <span>
                  {items.length} changed · {unchangedCount} unchanged
                </span>
                <span>retention {plan.retentionLimit} versions</span>
              </div>
              {plan.historyPurgedAt !== null && (
                <p className="border-b border-border bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground sm:px-5">
                  History before {formatDateTime(plan.historyPurgedAt)} was purged by a key
                  rotation.
                </p>
              )}
              {items.length === 0 ? (
                <div className="p-4 sm:p-5">
                  <EmptyState icon={History} title="No secret changes at this time">
                    Pick another environment or timestamp to review retained metadata.
                  </EmptyState>
                </div>
              ) : (
                <ul
                  className={cn(
                    "max-h-[360px] divide-y divide-border overflow-y-auto",
                    thinScrollbar,
                  )}
                >
                  {items.map((item) => {
                    const meta = STATUS_META[item.status];
                    const changes = item.changes
                      .map((change) => CHANGE_LABELS[change] ?? change)
                      .join(", ");
                    return (
                      <li key={item.secretId} className="px-4 py-2.5 sm:px-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate font-mono text-sm text-foreground">
                              {item.key}
                              {item.keyAtTarget && item.keyAtTarget !== item.key && (
                                <span className="ml-1.5 text-[11px] text-muted-foreground">
                                  was {item.keyAtTarget}
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {item.target
                                ? `v${item.target.version} · ${item.target.changeType} · ${item.target.scope} · ${item.target.valueType}`
                                : item.status === "added"
                                  ? "did not exist yet"
                                  : "state unavailable from retained history"}
                            </p>
                            {changes && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                changed: {changes}
                              </p>
                            )}
                            {item.blockedReason && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                restore blocked: {item.blockedReason.replace(/_/g, " ")}
                              </p>
                            )}
                            {item.versionHints.length > 0 && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                retained:{" "}
                                {item.versionHints
                                  .map((hint) => `v${hint.version} ${hint.changeType}`)
                                  .join(", ")}
                              </p>
                            )}
                          </div>
                          <span
                            className={cn(
                              "shrink-0 font-mono text-[11px] lowercase",
                              tone[meta.tone],
                            )}
                          >
                            {meta.label}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </DashboardCard>
  );
}
