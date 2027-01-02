"use client";

import { keysOfUsageApp } from "@repo/backend";
import { AppWindow, KeyRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  EmptyState,
  ListSkeleton,
  SegmentedTabs,
  StatusLabel,
  tabStrip,
} from "@/components/dashboard/primitives";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import { RecordingFooter } from "./recording-footer";
import {
  type ProjectUsage,
  type UsageApp,
  type UsageKey,
  useProjectUsage,
  useUsageLabels,
} from "./use-project-usage";

type Tab = "apps" | "quiet" | "keys" | "unread";

const row = "flex min-h-[4.25rem] items-center justify-between gap-4 px-5 py-3 sm:px-6";

/** An active app needs no label. */
export function StateLabel({ app }: { app: UsageApp }) {
  const { t } = useI18n();
  if (app.usedAfterRetirement) {
    return <StatusLabel status={t("usage.stillReads")} toneName="danger" />;
  }
  if (app.state === "active") return null;
  return (
    <StatusLabel
      status={t(app.state === "quiet" ? "usage.quiet" : "usage.retired")}
      toneName={app.state === "quiet" && !app.confirmed ? "warning" : "muted"}
    />
  );
}

function AppRows({ apps, usage, base }: { apps: UsageApp[]; usage: ProjectUsage; base: string }) {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const { appName, placesLabel } = useUsageLabels();
  return (
    <ul className="divide-y divide-border">
      {apps.map((app) => (
        <li key={app.id}>
          <Link
            href={`${base}/${app.id}`}
            className={`${row} transition-colors hover:bg-muted/30 ${focusRing} focus-visible:-outline-offset-2`}
          >
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <bdi className="text-sm font-medium wrap-anywhere text-foreground">
                  {appName(app)}
                </bdi>
                <StateLabel app={app} />
              </span>
              <span className="mt-1 block text-xs leading-5 wrap-anywhere text-muted-foreground">
                {placesLabel(app)}
              </span>
            </span>
            <span className="shrink-0 text-end text-xs leading-5 text-muted-foreground tabular-nums">
              <span className="block">
                {t("usage.keyCount", { count: keysOfUsageApp(app, usage.keys).length })}
              </span>
              <span className="block">{formatTimeAgo(app.lastSeenAt)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function KeyRows({ keys, apps, base }: { keys: UsageKey[]; apps: UsageApp[]; base: string }) {
  const { t } = useI18n();
  const { appName, readDay } = useUsageLabels();
  return (
    <ul className="divide-y divide-border">
      {keys.map((key) => {
        const users = apps.filter((app) => keysOfUsageApp(app, [key]).length > 0);
        const latest = key.uses[0]?.lastReadAt;
        return (
          <li key={key.secretId} className={row}>
            <div className="min-w-0">
              <KeyName name={key} />
              <p className="mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
                {users.length === 0
                  ? t("usage.neverRead")
                  : users.map((app, index) => (
                      <span key={app.id}>
                        {index > 0 && ", "}
                        <Link
                          href={`${base}/${app.id}`}
                          className={`text-foreground/80 underline-offset-4 hover:underline ${focusRing}`}
                        >
                          <bdi>{appName(app)}</bdi>
                        </Link>
                      </span>
                    ))}
              </p>
            </div>
            {latest !== undefined && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {readDay(latest)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A key with the place it is in. */
export function KeyName({
  name,
}: {
  name: { key: string; environment: string; folder: string | null };
}) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <code dir="ltr" className="font-mono text-[13px] wrap-anywhere text-foreground">
        {name.key}
      </code>
      <bdi className="text-xs text-muted-foreground">
        {name.folder === null ? name.environment : `${name.environment} / ${name.folder}`}
      </bdi>
    </p>
  );
}

export function UsageOverview() {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { usage, apps, base } = useProjectUsage();
  const [tab, setTab] = useState<Tab>("apps");

  const header = (
    <PageHeader
      back={{ href: base.replace(/\/usage$/, ""), label: t("usage.backToProject") }}
      title={t("usage.title")}
      description={usage?.projectName}
    />
  );
  if (!usage) {
    return (
      <div className="ph-no-capture site-enter site-sheet">
        {header}
        <div className="min-h-dvh bg-background">
          <div aria-hidden="true" className={`${tabStrip} h-[3.3125rem]`} />
          <ListSkeleton label={t("usage.title")} rows={6} />
        </div>
      </div>
    );
  }

  const quiet = apps.filter((app) => app.state === "quiet");
  const unread = usage.keys.filter((key) => key.unread);
  const shownApps = tab === "quiet" ? quiet : apps;
  const shownKeys = tab === "unread" ? unread : usage.keys;
  const { afterDays, readyAt } = usage.unread;
  const isTooEarly = readyAt !== null && readyAt > Date.now();

  const empty = {
    apps: <EmptyState icon={AppWindow} title={t("usage.emptyApps")} />,
    quiet: <EmptyState icon={AppWindow} title={t("usage.emptyQuiet")} />,
    keys: <EmptyState icon={KeyRound} title={t("usage.emptyKeys")} />,
    unread: (
      <EmptyState
        icon={KeyRound}
        title={
          readyAt === null
            ? t("usage.recordingOff")
            : isTooEarly
              ? t("usage.unreadReady", { days: afterDays, date: formatDate(readyAt) })
              : t("usage.emptyUnread", { days: afterDays })
        }
      />
    ),
  }[tab];
  const isAppTab = tab === "apps" || tab === "quiet";

  return (
    <div className="ph-no-capture site-enter site-sheet">
      {header}
      <div className="bg-background">
        <div className={tabStrip}>
          <SegmentedTabs
            label={t("usage.title")}
            value={tab}
            onChange={setTab}
            options={[
              { value: "apps", label: t("usage.apps"), count: apps.length },
              { value: "quiet", label: t("usage.quiet"), count: quiet.length },
              { value: "keys", label: t("usage.keys"), count: usage.keys.length },
              { value: "unread", label: t("usage.unread"), count: unread.length },
            ]}
          />
        </div>
        <div className="min-h-[24rem]">
          {(isAppTab ? shownApps : shownKeys).length === 0 ? (
            <div className="p-5 sm:p-6">{empty}</div>
          ) : isAppTab ? (
            <AppRows apps={shownApps} usage={usage} base={base} />
          ) : (
            <KeyRows keys={shownKeys} apps={apps} base={base} />
          )}
        </div>
      </div>
      <RecordingFooter usage={usage} />
    </div>
  );
}
