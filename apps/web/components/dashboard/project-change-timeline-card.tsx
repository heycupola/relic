"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useQuery } from "convex/react";
import { History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Select } from "@/components/select";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SCOPE_LABELS, VALUE_TYPE_LABELS } from "@/lib/vault-labels";
import { focusRing } from "@/lib/styles";
import {
  dashboardInput,
  DashboardCard,
  EmptyState,
  type Tone,
  thinScrollbar,
  tone,
} from "./primitives";

export interface ActivityEnvironment {
  id: string;
  name: string;
  slug: string;
}

type TimelineStatus = "unchanged" | "changed" | "removed" | "added" | "renamed" | "unavailable";

const STATUS_META: Record<TimelineStatus, { label: MessageKey; tone: Tone }> = {
  changed: { label: "team.statusChanged", tone: "warning" },
  removed: { label: "team.statusRemoved", tone: "danger" },
  renamed: { label: "team.statusRenamed", tone: "info" },
  added: { label: "team.statusAdded", tone: "success" },
  unavailable: { label: "team.statusUnavailable", tone: "muted" },
  unchanged: { label: "team.statusUnchanged", tone: "muted" },
};

const CHANGE_LABELS: Record<string, MessageKey> = {
  value: "team.fieldValue",
  scope: "team.fieldScope",
  valueType: "team.fieldType",
};

const VERSION_LABELS: Record<string, MessageKey> = {
  updated: "team.statusChanged",
  deleted: "team.statusRemoved",
  restored: "team.versionRestored",
};

const BLOCKED_LABELS: Record<string, MessageKey> = {
  would_delete: "team.blockedWouldDelete",
  renamed: "team.statusRenamed",
  name_in_use: "team.blockedNameInUse",
  retired_key: "team.blockedRetiredKey",
  scope_change: "team.blockedScope",
  unavailable: "team.statusUnavailable",
};

function toDateTimeLocal(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const HOUR_MS = 60 * 60 * 1000;
const PRESETS = [0, HOUR_MS, 24 * HOUR_MS, 7 * 24 * HOUR_MS];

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
  const { t } = useI18n();
  const { formatDateTime, formatTimeAgo } = useFormat();
  /** Falls back to the raw value when the server sends one this client does not know yet. */
  const label = (labels: Record<string, MessageKey>, value: string) => {
    const key = labels[value];
    return key ? t(key) : value.replace(/_/g, " ");
  };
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
      title={t("team.changes")}
      description={t("team.changesText")}
      bodyClassName="p-0 sm:p-0"
    >
      {environments.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={History} title={t("vault.noEnvironments")}>
            {t("team.changesNoEnvironment")}
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="space-y-3 border-b border-border px-5 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2">
              <label className="space-y-1">
                <span className="block text-xs text-muted-foreground">{t("team.environment")}</span>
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
                <span className="block text-xs text-muted-foreground">{t("team.pointInTime")}</span>
                <input
                  type="datetime-local"
                  value={toDateTimeLocal(at)}
                  max={toDateTimeLocal(serverTime)}
                  onChange={(event) => {
                    const next = new Date(event.target.value).getTime();
                    if (Number.isFinite(next)) setAt(next);
                  }}
                  className={cn(dashboardInput, "min-h-11")}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((offset) => (
                <button
                  key={offset}
                  type="button"
                  onClick={() => setAt(Math.max(0, serverTime - offset))}
                  className={cn(
                    " border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground hover:text-foreground",
                    focusRing,
                  )}
                >
                  {offset === 0 ? t("team.now") : formatTimeAgo(serverTime - offset, serverTime)}
                </button>
              ))}
              {!inPast && (
                <span className="text-xs text-muted-foreground">{t("team.pickPast")}</span>
              )}
            </div>
          </div>

          {plan === undefined ? (
            <div
              className="space-y-2.5 p-5 animate-pulse motion-reduce:animate-none sm:p-6"
              aria-busy="true"
            >
              <span className="sr-only">
                {t("dashboard.section.loading", { label: t("team.changes") })}
              </span>
              <div className="h-4 w-40 bg-muted" />
              <div className="h-10 w-full bg-muted/70" />
              <div className="h-10 w-full bg-muted/70" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-2 text-xs text-muted-foreground sm:px-6">
                <span className="font-mono tabular-nums">{formatDateTime(plan.at)}</span>
                <span>
                  {t("team.changesCount", { changed: items.length, unchanged: unchangedCount })}
                </span>
                <span>{t("team.retention", { count: plan.retentionLimit })}</span>
              </div>
              {plan.historyPurgedAt !== null && (
                <p className="border-b border-border bg-muted/20 px-5 py-2 text-xs text-muted-foreground sm:px-6">
                  {t("team.purged", { date: formatDateTime(plan.historyPurgedAt) })}
                </p>
              )}
              {items.length === 0 ? (
                <div className="p-5 sm:p-6">
                  <EmptyState icon={History} title={t("team.noChanges")}>
                    {t("team.noChangesText")}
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
                      .map((change) => label(CHANGE_LABELS, change))
                      .join(", ");
                    return (
                      <li key={item.secretId} className="px-5 py-2.5 sm:px-6">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate font-mono text-sm text-foreground">
                              {item.key}
                              {item.keyAtTarget && item.keyAtTarget !== item.key && (
                                <span className="ms-1.5 text-xs text-muted-foreground">
                                  {t("team.was", { name: item.keyAtTarget })}
                                </span>
                              )}
                            </p>
                            <p className="mt-1 text-xs leading-5 text-muted-foreground">
                              {item.target
                                ? [
                                    `v${item.target.version}`,
                                    label(VERSION_LABELS, item.target.changeType),
                                    label(SCOPE_LABELS, item.target.scope),
                                    label(VALUE_TYPE_LABELS, item.target.valueType),
                                  ].join(" · ")
                                : item.status === "added"
                                  ? t("team.notYet")
                                  : t("team.noState")}
                            </p>
                            {changes && (
                              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                {t("team.changedFields", { fields: changes })}
                              </p>
                            )}
                            {item.blockedReason && (
                              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                {t("team.restoreBlocked", {
                                  reason: label(BLOCKED_LABELS, item.blockedReason),
                                })}
                              </p>
                            )}
                            {item.versionHints.length > 0 && (
                              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                {t("team.retained", {
                                  versions: item.versionHints
                                    .map(
                                      (hint) =>
                                        `v${hint.version} ${label(VERSION_LABELS, hint.changeType)}`,
                                    )
                                    .join(", "),
                                })}
                              </p>
                            )}
                          </div>
                          <span
                            className={cn("shrink-0 font-mono text-xs lowercase", tone[meta.tone])}
                          >
                            {t(meta.label)}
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
