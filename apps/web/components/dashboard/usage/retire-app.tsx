"use client";

import { api, groupUsageApps, keyProviderOf } from "@repo/backend";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AppWindow, ExternalLink } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  CardSkeleton,
  DashboardCard,
  EmptyState,
  StatusLabel,
} from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { dangerButton, rowActionButton } from "@/lib/styles";
import { KeyName } from "./usage-overview";
import { type UsageApp, useProjectUsage, useUsageLabels } from "./use-project-usage";

type Plan = FunctionReturnType<typeof api.usage.getRetirePlan>;
type PlanKey = Plan["keys"][number];
const DAYS = 60;

const row = "flex min-h-[4.25rem] items-center justify-between gap-4 px-5 py-3 sm:px-6";

function PlanKeyRow({ item, showsProvider }: { item: PlanKey; showsProvider: boolean }) {
  const { t } = useI18n();
  const { appName, readDay } = useUsageLabels();
  const provider = keyProviderOf(item.key);
  const others = groupUsageApps(item.alsoUsedBy).map((other) => {
    const latest = Math.max(...other.places.map((place) => place.lastReadAt));
    return `${appName(other)} (${readDay(latest)})`;
  });
  return (
    <li className={row}>
      <div className="min-w-0">
        <KeyName name={item} />
        {others.length > 0 && (
          <p className="mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
            {t("usage.alsoUsedBy", { apps: others.join(", ") })}
          </p>
        )}
      </div>
      {item.status !== "open" ? (
        <StatusLabel
          status={t(item.status === "rotated" ? "usage.replaced" : "usage.deleted")}
          toneName="success"
        />
      ) : (
        showsProvider &&
        provider?.url && (
          <a
            href={provider.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`shrink-0 ${rowActionButton}`}
          >
            {t("usage.openProvider", { provider: provider.name })}
            <ExternalLink className="size-3" aria-hidden="true" />
            <span className="sr-only"> {t("settings.newTab")}</span>
          </a>
        )
      )}
    </li>
  );
}

function RetirePlan({ app, plan }: { app: UsageApp; plan: Plan }) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { appName } = useUsageLabels();
  const retire = useMutation(api.usage.retireConsumer);
  // Only what differs from the suggestion: an account of this app alone stops, a shared one stays.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const isChosen = (account: Plan["serviceAccounts"][number]) =>
    (account.alsoUsedBy.length === 0) !== changed.has(account.id);
  const chosen = plan.serviceAccounts.filter(isChosen);
  const isDone = plan.retiredAt !== null && !app.usedAfterRetirement;

  const submit = async () => {
    setIsSaving(true);
    setFailed(false);
    try {
      await retire({
        consumerIds: app.places.map((place) => place.id),
        serviceAccountIds: chosen.map((account) => account.id),
        allowShared: chosen.some((account) => account.alsoUsedBy.length > 0),
      });
      setChanged(new Set());
    } catch {
      setFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  const people = new Set(
    app.places.flatMap((place) =>
      place.userEmail && place.kind !== "preview" ? [place.userEmail] : [],
    ),
  );
  const remains = [
    ...[...people].map((person) => t("usage.keepsAccess", { person })),
    ...app.places
      .filter((place) => place.kind === "platform")
      .map((place) => t("usage.keepsCopies", { name: place.name ?? appName(app) })),
    ...plan.grants.map((grant) =>
      t("usage.keepsGrant", {
        environment: grant.environment,
        date: formatDate(grant.expiresAt),
      }),
    ),
    t("usage.keepsValues"),
  ];
  const gaps = [
    !plan.recordingEnabled
      ? t("usage.gapOff")
      : !plan.isRecordComplete && t("usage.gapShort", { date: formatDate(plan.recordingSince) }),
    plan.olderClientSeenAt !== null && t("usage.gapOlder"),
  ].filter((gap) => gap !== false);

  const own = plan.keys.filter((key) => key.onlyHere);
  const shared = plan.keys.filter((key) => !key.onlyHere);
  const stopsNothing = plan.serviceAccounts.length === 0 && plan.previews.length === 0;

  const stops = (!isDone || !stopsNothing) && (
    <DashboardCard title={t("usage.stops")} bodyClassName="p-0 sm:p-0">
      <ul className="divide-y divide-border">
        {plan.serviceAccounts.map((account) => (
          <li key={account.id}>
            <label
              className={`${row} cursor-pointer justify-start transition-colors hover:bg-muted/30`}
            >
              <input
                type="checkbox"
                checked={isChosen(account)}
                disabled={!plan.canRetire}
                onChange={() => {
                  const next = new Set(changed);
                  if (!next.delete(account.id)) next.add(account.id);
                  setChanged(next);
                }}
                className="size-4 shrink-0 accent-foreground"
              />
              <span className="min-w-0 text-sm wrap-anywhere">
                {t("usage.account", { name: account.name })}
                {account.alsoUsedBy.length > 0 && (
                  <span className="block text-xs leading-5 text-amber-700 dark:text-amber-400">
                    {t("usage.alsoStops", {
                      apps: groupUsageApps(account.alsoUsedBy).map(appName).join(", "),
                    })}
                  </span>
                )}
              </span>
            </label>
          </li>
        ))}
        {plan.previews.map((name) => (
          <li key={name} className={`${row} text-sm`}>
            {t("usage.preview", { name })}
          </li>
        ))}
        {stopsNothing && (
          <li className={`${row} text-sm text-foreground/65`}>{t("usage.stopsNothing")}</li>
        )}
      </ul>
    </DashboardCard>
  );

  return (
    <>
      {stops}
      <DashboardCard title={t("usage.cannotStop")}>
        <ul className="space-y-2 text-sm leading-relaxed wrap-anywhere text-foreground/70">
          {remains.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </DashboardCard>
      {plan.canRetire && (!isDone || chosen.length > 0) && (
        <div className="flex flex-col gap-3 bg-background px-5 py-4 sm:flex-row sm:items-center sm:px-6">
          <button
            type="button"
            disabled={isSaving}
            aria-busy={isSaving}
            onClick={() => void submit()}
            className={`min-h-11 px-5 text-sm ${dangerButton}`}
          >
            {isSaving && <DotSpinner inline />}
            {t("usage.retire")}
          </button>
          {failed && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {t("usage.retireError")}
            </p>
          )}
        </div>
      )}
      <DashboardCard
        title={t("usage.ownKeys")}
        description={own.length > 0 && t("usage.ownKeysStep")}
        bodyClassName="p-0 sm:p-0"
      >
        {gaps.length > 0 && (
          <div className="space-y-1 border-b border-border bg-amber-500/10 px-5 py-3 text-sm text-pretty text-amber-800 sm:px-6 dark:text-amber-300">
            {gaps.map((gap) => (
              <p key={gap}>{gap}</p>
            ))}
          </div>
        )}
        <ul className="divide-y divide-border">
          {own.map((item) => (
            <PlanKeyRow key={item.secretId} item={item} showsProvider />
          ))}
          {own.length === 0 && (
            <li className={`${row} text-sm text-foreground/65`}>{t("usage.emptyKeys")}</li>
          )}
        </ul>
      </DashboardCard>
      {shared.length > 0 && (
        <DashboardCard title={t("usage.sharedKeys", { days: DAYS })} bodyClassName="p-0 sm:p-0">
          <ul className="divide-y divide-border">
            {shared.map((item) => (
              <PlanKeyRow key={item.secretId} item={item} showsProvider={false} />
            ))}
          </ul>
        </DashboardCard>
      )}
    </>
  );
}

export function RetireAppPage() {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { usage, app, base } = useProjectUsage();
  const { appName } = useUsageLabels();
  const plan = useQuery(
    api.usage.getRetirePlan,
    app ? { consumerIds: app.places.map((place) => place.id) } : "skip",
  );
  const back = {
    href: app ? `${base}/${app.id}` : base,
    label: app ? appName(app) : t("usage.title"),
  };

  if (usage && !app) {
    return (
      <div className="ph-no-capture site-enter site-sheet">
        <PageHeader back={back} title={t("usage.title")} />
        <div className="bg-background p-5 sm:p-6">
          <EmptyState icon={AppWindow} title={t("usage.notFound")} />
        </div>
      </div>
    );
  }
  return (
    <div className="ph-no-capture site-enter site-sheet">
      <PageHeader
        back={back}
        title={app ? t("usage.retireTitle", { app: appName(app) }) : undefined}
        description={
          plan?.retiredAt ? t("usage.retiredOn", { date: formatDate(plan.retiredAt) }) : undefined
        }
      />
      {app && plan ? (
        <RetirePlan app={app} plan={plan} />
      ) : (
        <>
          <CardSkeleton label={t("usage.stops")} rows={1} />
          <CardSkeleton label={t("usage.cannotStop")} rows={2} />
          <CardSkeleton label={t("usage.ownKeys")} rows={4} />
        </>
      )}
    </div>
  );
}
