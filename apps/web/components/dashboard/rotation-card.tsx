"use client";

import { AlertTriangle, Clock, RefreshCw } from "lucide-react";
import { useFormat } from "@/lib/format";
import { Trans, type Translate, useI18n } from "@/lib/i18n";
import { DashboardCard, EmptyState, thinScrollbar, tone } from "./primitives";

interface RotationAlert {
  secretId: string;
  key: string;
  projectId: string;
  projectName: string;
  environmentName: string;
  folderName: string | null;
  ageDays: number;
  rotateEveryDays: number | null;
  policySource: "secret" | "environment" | null;
  status: "ok" | "due_soon" | "overdue" | "no_policy";
  daysUntilDue: number | null;
}

interface RotationCardProps {
  alerts: {
    items: RotationAlert[];
    overdueCount: number;
    dueSoonCount: number;
    truncated: boolean;
  };
  className?: string;
}

function formatDue(alert: RotationAlert, t: Translate, formatDays: (days: number) => string) {
  if (alert.daysUntilDue === null) return null;
  if (alert.daysUntilDue < 0)
    return t("dashboard.rotation.overdueBy", { duration: formatDays(-alert.daysUntilDue) });
  if (alert.daysUntilDue === 0) return t("dashboard.rotation.dueToday");
  return t("dashboard.rotation.dueIn", { duration: formatDays(alert.daysUntilDue) });
}

export function RotationCard({ alerts, className }: RotationCardProps) {
  const { t } = useI18n();
  const { formatDays } = useFormat();
  const { items, overdueCount, dueSoonCount, truncated } = alerts;

  return (
    <DashboardCard
      title={t("dashboard.rotation.title")}
      description={
        items.length > 0 && (
          <span className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
            <span className={overdueCount ? tone.danger : tone.muted}>
              {t("dashboard.rotation.overdue", { count: overdueCount })}
            </span>
            <span className={dueSoonCount ? tone.warning : tone.muted}>
              {t("dashboard.rotation.dueSoon", { count: dueSoonCount })}
            </span>
          </span>
        )
      }
      footer={
        truncated && (
          <Trans
            id="dashboard.rotation.truncated"
            values={{
              count: items.length,
              command: (
                <code dir="ltr" className="font-mono text-foreground">
                  relic rotation status
                </code>
              ),
            }}
          />
        )
      }
      className={className}
      bodyClassName={items.length > 0 ? "p-0 sm:p-0" : "flex items-center justify-center"}
    >
      {items.length === 0 ? (
        <EmptyState icon={RefreshCw} title={t("dashboard.rotation.empty")}>
          <Trans
            id="dashboard.rotation.setPolicy"
            values={{
              command: (
                <code
                  dir="ltr"
                  className="mt-2 block font-mono text-xs leading-5 text-foreground/80"
                >
                  <span className="whitespace-nowrap">relic rotation set</span>{" "}
                  <span className="whitespace-nowrap">-e production --every 90</span>
                </code>
              ),
            }}
          />
        </EmptyState>
      ) : (
        <ul className={`max-h-[320px] divide-y divide-border overflow-y-auto ${thinScrollbar}`}>
          {items.map((alert) => {
            const isOverdue = alert.status === "overdue";
            const StatusIcon = isOverdue ? AlertTriangle : Clock;
            return (
              <li
                key={alert.secretId}
                className="space-y-1 px-5 py-3 text-xs leading-5 text-muted-foreground transition-colors hover:bg-muted/30 sm:px-6"
              >
                <code
                  dir="ltr"
                  className="block font-mono text-[13px] wrap-anywhere text-foreground"
                >
                  {alert.folderName ? `${alert.folderName}/${alert.key}` : alert.key}
                </code>
                <p className="wrap-anywhere">
                  <bdi dir="ltr">
                    {alert.projectName} / {alert.environmentName}
                  </bdi>
                </p>
                <div className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
                  <span
                    className={`inline-flex items-center gap-1 ${
                      isOverdue ? tone.danger : tone.warning
                    }`}
                  >
                    <StatusIcon className="size-3 shrink-0" aria-hidden="true" />
                    {formatDue(alert, t, formatDays)}
                  </span>
                  <span>
                    {alert.ageDays < 1
                      ? t("dashboard.rotation.ageUnder", { duration: formatDays(1) })
                      : t("dashboard.rotation.age", { duration: formatDays(alert.ageDays) })}
                  </span>
                  {alert.rotateEveryDays !== null && (
                    <span>
                      {t(
                        alert.policySource === "environment"
                          ? "dashboard.rotation.everyEnvironment"
                          : "dashboard.rotation.every",
                        { duration: formatDays(alert.rotateEveryDays) },
                      )}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardCard>
  );
}
