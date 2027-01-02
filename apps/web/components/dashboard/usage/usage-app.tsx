"use client";

import { api, keysOfUsageApp } from "@repo/backend";
import { useMutation } from "convex/react";
import { AppWindow } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import { CardSkeleton, DashboardCard, EmptyState } from "@/components/dashboard/primitives";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { dangerButton, rowActionButton, secondaryButton } from "@/lib/styles";
import { KeyName, StateLabel } from "./usage-overview";
import { type UsageApp, useProjectUsage, useUsageLabels } from "./use-project-usage";

/** Relic only suggests that an app is quiet. This asks the person who knows. */
function QuietQuestion({ app }: { app: UsageApp }) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const confirm = useMutation(api.usage.confirmConsumerState);
  const [failed, setFailed] = useState(false);
  const answer = (state: "active" | "quiet") => {
    setFailed(false);
    confirm({ consumerIds: app.places.map((place) => place.id), state }).catch(() =>
      setFailed(true),
    );
  };
  return (
    <div className="flex flex-col gap-3 bg-background px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <p className="text-sm text-pretty">
        {failed ? t("common.error") : t("usage.question", { date: formatDate(app.lastSeenAt) })}
      </p>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={() => answer("active")} className={rowActionButton}>
          {t("usage.confirmActive")}
        </button>
        <button type="button" onClick={() => answer("quiet")} className={rowActionButton}>
          {t("usage.confirmQuiet")}
        </button>
      </div>
    </div>
  );
}

function BringBack({ app }: { app: UsageApp }) {
  const { t } = useI18n();
  const confirm = useMutation(api.usage.confirmConsumerState);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        setFailed(false);
        confirm({ consumerIds: app.places.map((place) => place.id), state: "active" }).catch(() =>
          setFailed(true),
        );
      }}
      className={`min-h-11 px-3.5 text-sm ${secondaryButton}`}
    >
      {failed ? t("common.error") : t("usage.bringBack")}
    </button>
  );
}

export function UsageAppPage() {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const { usage, apps, app, base } = useProjectUsage();
  const { appName, placeLabel, readDay } = useUsageLabels();
  const back = { href: base, label: t("usage.title") };

  if (!usage) {
    return (
      <div className="ph-no-capture site-enter site-sheet">
        <PageHeader back={back} />
        <CardSkeleton label={t("usage.places")} rows={2} />
        <CardSkeleton label={t("usage.keys")} rows={5} />
      </div>
    );
  }
  if (!app) {
    return (
      <div className="ph-no-capture site-enter site-sheet">
        <PageHeader back={back} title={t("usage.title")} />
        <div className="bg-background p-5 sm:p-6">
          <EmptyState icon={AppWindow} title={t("usage.notFound")} />
        </div>
      </div>
    );
  }

  const keys = keysOfUsageApp(app, usage.keys);
  const isRetired = app.state === "retired";
  return (
    <div className="ph-no-capture site-enter site-sheet">
      <PageHeader
        back={back}
        title={appName(app)}
        actions={
          usage.canRetire && (
            <>
              {isRetired && <BringBack app={app} />}
              <Link
                href={`${base}/${app.id}/retire`}
                className={`inline-flex min-h-11 items-center px-3.5 text-sm ${
                  isRetired && !app.usedAfterRetirement ? secondaryButton : dangerButton
                }`}
              >
                {isRetired && !app.usedAfterRetirement ? t("usage.openKeys") : t("usage.retire")}
              </Link>
            </>
          )
        }
      />
      {app.state === "quiet" && !app.confirmed && usage.canConfirm && <QuietQuestion app={app} />}
      <DashboardCard
        title={t("usage.places")}
        action={<StateLabel app={app} />}
        bodyClassName="p-0 sm:p-0"
      >
        <ul className="divide-y divide-border">
          {app.places.map((place) => (
            <li
              key={place.id}
              className="flex min-h-[4.25rem] items-center justify-between gap-4 px-5 py-3 sm:px-6"
            >
              <div className="min-w-0">
                <bdi className="text-sm font-medium wrap-anywhere">{placeLabel(place)}</bdi>
                <p className="text-xs leading-5 wrap-anywhere text-muted-foreground">
                  {[
                    place.userEmail,
                    ...place.serviceAccounts.map((account) =>
                      t("usage.account", { name: account.name }),
                    ),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatTimeAgo(place.lastSeenAt)}
              </span>
            </li>
          ))}
        </ul>
      </DashboardCard>
      <DashboardCard title={t("usage.keys")} bodyClassName="p-0 sm:p-0">
        <ul className="divide-y divide-border">
          {keys.map((key) => {
            const others = apps.filter(
              (other) => other.id !== app.id && keysOfUsageApp(other, [key]).length > 0,
            );
            return (
              <li
                key={key.secretId}
                className="flex min-h-[4.25rem] items-center justify-between gap-4 px-5 py-3 sm:px-6"
              >
                <div className="min-w-0">
                  <KeyName name={key} />
                  {others.length > 0 && (
                    <p className="mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
                      {t("usage.alsoUsedBy", { apps: others.map(appName).join(", ") })}
                    </p>
                  )}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {readDay(key.lastReadAt)}
                </span>
              </li>
            );
          })}
        </ul>
      </DashboardCard>
    </div>
  );
}
