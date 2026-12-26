"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityLogsCard } from "@/components/dashboard/activity-logs-card";
import { ApiKeysCard } from "@/components/dashboard/api-keys-card";
import { AppsCard } from "@/components/dashboard/app-promos";
import { GetStartedCard } from "@/components/dashboard/get-started-card";
import { PageHeader } from "@/components/dashboard/page-header";
import { PlanCard } from "@/components/dashboard/plan-card";
import { CardSkeleton } from "@/components/dashboard/primitives";
import {
  type DashboardProject,
  ProjectsOverviewCard,
} from "@/components/dashboard/projects-overview-card";
import { QuickActionsCard } from "@/components/dashboard/quick-actions-card";
import { RotationCard } from "@/components/dashboard/rotation-card";
import { ServiceAccountsCard } from "@/components/dashboard/service-accounts-card";
import { Dialog } from "@/components/dialog";
import { UpgradeToProDialog } from "@/components/dashboard/upgrade-pro-dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { StatusBox } from "@/components/status-box";
import { useDismissed } from "@/hooks/useDismissed";
import { usePaginatedActionLogs } from "@/hooks/usePaginatedActionLogs";
import { useProCheckout } from "@/hooks/useProCheckout";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { primaryButton, secondaryButton } from "@/lib/styles";

type UpgradeState = "idle" | "choosing" | "already_pro" | "redirecting" | "error";

/**
 * Handles `/dashboard?action=upgrade` links. The pricing page adds the billing interval, so checkout
 * starts right away. Links from the CLI have none, so the person picks one first.
 */
function useUpgradeFromUrl(
  hasPro: boolean | undefined,
  hasYearly: boolean | undefined,
  onState: (state: UpgradeState) => void,
) {
  const { startCheckout } = useProCheckout();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current || hasPro === undefined || hasYearly === undefined) return;

    const url = new URL(window.location.href);
    if (url.searchParams.get("action") !== "upgrade") return;

    handled.current = true;
    const interval = url.searchParams.get("billing");
    url.searchParams.delete("action");
    url.searchParams.delete("billing");
    window.history.replaceState({}, "", url.toString());

    if (hasPro) {
      onState("already_pro");
      return;
    }

    if (hasYearly && interval !== "month" && interval !== "year") {
      onState("choosing");
      return;
    }

    onState("redirecting");
    void startCheckout(interval === "year" ? "year" : "month").then((result) => {
      if (result !== "redirecting") onState(result);
    });
  }, [hasPro, hasYearly, startCheckout, onState]);
}

const STATUS_ORDER = { owned: 0, shared: 0, restricted: 1, archived: 2 } as const;

const GET_STARTED_DISMISSED_KEY = "relic:get-started-dismissed";
/** Owners whose first project is older than this are past onboarding even if no secret shows up in the first page of activity. */
const ESTABLISHED_AFTER_MS = 7 * 86_400_000;

const OVERVIEW_GRID =
  "grid gap-px xl:grid-cols-[minmax(0,1fr)_19rem] min-[120rem]:grid-cols-[minmax(0,1fr)_22rem]";
/** Projects and activity stand side by side once the window is wide enough for both. */
const OVERVIEW_MAIN = "flex min-w-0 flex-col gap-px min-[120rem]:grid min-[120rem]:grid-cols-2";

function OverviewSkeleton() {
  const { t } = useI18n();
  return (
    <div className={`min-h-dvh ${OVERVIEW_GRID}`}>
      <div className={OVERVIEW_MAIN}>
        <CardSkeleton label={t("dashboard.section.projects")} rows={4} />
        <CardSkeleton label={t("dashboard.section.activity")} rows={6} className="flex-1" />
      </div>
      <div className="grid min-w-0 gap-px md:grid-cols-2 xl:flex xl:flex-col">
        <CardSkeleton label={t("dashboard.section.plan")} rows={3} />
        <CardSkeleton label={t("dashboard.section.rotation")} rows={3} className="xl:flex-1" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "dashboard" });
  }, []);
  const { data: session } = authClient.useSession();
  const enabled = session?.user ? {} : "skip";

  const userData = useQuery(api.user.getCurrentUser, enabled);
  const projectsData = useQuery(api.project.listUserProjects, enabled);
  const sharedProjectsData = useQuery(
    api.projectShare.listActiveSharedProjectsForCurrentUser,
    enabled,
  );
  const apiKeysData = useQuery(api.apiKey.listApiKeys, enabled);
  const billing = useQuery(api.billing.getBillingOverview, enabled);
  const rotationAlerts = useQuery(api.rotation.listRotationAlerts, enabled);
  const {
    logs: actionLogs,
    isLoading: logsLoading,
    canLoadMore,
    isLoadingMore,
    loadMore,
  } = usePaginatedActionLogs(!!session?.user);

  const [upgradeState, setUpgradeState] = useState<UpgradeState>("idle");
  useUpgradeFromUrl(
    userData?.hasPro,
    billing && billing.offer?.yearlyPriceUsd != null,
    setUpgradeState,
  );

  const isLoading =
    userData === undefined ||
    projectsData === undefined ||
    sharedProjectsData === undefined ||
    apiKeysData === undefined ||
    billing === undefined ||
    rotationAlerts === undefined ||
    logsLoading;

  const projects = useMemo<DashboardProject[]>(() => {
    const byId = new Map<string, DashboardProject>();

    for (const p of projectsData?.projects ?? []) {
      byId.set(p.id, {
        id: p.id,
        name: p.name,
        status: p.status,
        isOwner: true,
        shareCount: p.shareUsageCount ?? 0,
        since: p.createdAt,
      });
    }
    for (const s of sharedProjectsData?.shares ?? []) {
      if (byId.has(s.projectId)) continue;
      byId.set(s.projectId, {
        id: s.projectId,
        name: s.projectName,
        status: s.status,
        isOwner: false,
        shareCount: 0,
        ownerName: s.ownerName !== "Unknown" ? s.ownerName : s.ownerEmail,
        since: s.sharedAt,
      });
    }

    return Array.from(byId.values()).sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name),
    );
  }, [projectsData?.projects, sharedProjectsData?.shares]);

  const hasPro = userData?.hasPro ?? false;
  const ownedActive = projects.filter((p) => p.isOwner && p.status !== "archived");
  const ownedUnlocked = ownedActive.filter((p) => p.status === "owned");
  const activeApiKeys = (apiKeysData ?? []).filter(
    (k) => !k.revokedAt && !(k.expiresAt && k.expiresAt < Date.now()),
  ).length;

  const excessProjects = billing
    ? Math.max(0, billing.projects.active - billing.projects.included)
    : 0;
  const showGraceNotice = billing?.inGracePeriod && excessProjects > 0;
  const showReadOnlyNotice = billing?.canWrite === false;
  const showRestrictedNotice = billing?.isRestricted && excessProjects > 0 && !showReadOnlyNotice;
  const freeEndsAt = billing?.freeEndsAt ?? null;
  const isNewUser = !isLoading && projects.length === 0;

  const [getStartedDismissed, dismissGetStarted] = useDismissed(GET_STARTED_DISMISSED_KEY);
  const hasSecrets =
    actionLogs.some((log) => log.action.startsWith("secret")) ||
    ownedActive.some((p) => p.since !== undefined && Date.now() - p.since > ESTABLISHED_AFTER_MS);
  const showGetStarted = !isLoading && !getStartedDismissed && !(projects.length > 0 && hasSecrets);

  return (
    <>
      <UpgradeToProDialog
        open={upgradeState === "choosing"}
        onClose={() => setUpgradeState("idle")}
      />

      <Dialog open={upgradeState === "redirecting"} onClose={() => void 0} closeOnBackdrop={false}>
        <div className="space-y-4 p-6 text-center">
          <DotSpinner shape="atom" className="mx-auto block size-10 text-ink" />
          <div className="space-y-1" role="status">
            <h2 className="text-lg font-medium tracking-tight">{t("dashboard.upgrade.title")}</h2>
            <p className="text-sm text-foreground/65">{t("dashboard.upgrade.redirecting")}</p>
          </div>
        </div>
      </Dialog>

      <Dialog open={upgradeState === "already_pro"} onClose={() => setUpgradeState("idle")}>
        <div className="space-y-5 p-5">
          <h2 className="text-lg font-medium tracking-tight">
            {t("dashboard.upgrade.alreadyPro")}
          </h2>
          <button
            type="button"
            onClick={() => setUpgradeState("idle")}
            className={`w-full min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {t("common.close")}
          </button>
        </div>
      </Dialog>

      <Dialog open={upgradeState === "error"} onClose={() => setUpgradeState("idle")}>
        <div className="space-y-5 p-5">
          <div className="space-y-2">
            <h2 className="text-lg font-medium tracking-tight">{t("dashboard.upgrade.failed")}</h2>
            <p className="text-sm leading-relaxed text-foreground/70">
              {t("dashboard.upgrade.retry")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setUpgradeState("idle")}
            className={`w-full min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.close")}
          </button>
        </div>
      </Dialog>

      <div className="site-enter site-sheet">
        <PageHeader title={t("dashboard.nav.overview")} />

        {(showGraceNotice || showRestrictedNotice || showReadOnlyNotice || freeEndsAt !== null) && (
          <div className="space-y-3 bg-background px-5 py-5 sm:px-6">
            {showGraceNotice && (
              <StatusBox variant="warning">
                <h2 className="text-sm font-medium text-foreground">
                  {t("dashboard.billing.ended")}
                </h2>
                <p className="mt-1 text-pretty">
                  {billing.plan === "none"
                    ? t("dashboard.billing.graceReadOnly", {
                        days: billing.gracePeriodDaysRemaining,
                      })
                    : t("dashboard.billing.grace", {
                        days: billing.gracePeriodDaysRemaining,
                        count: excessProjects,
                      })}
                </p>
              </StatusBox>
            )}
            {showReadOnlyNotice && (
              <StatusBox variant="warning">
                <h2 className="text-sm font-medium text-foreground">
                  {t("dashboard.billing.readOnly")}
                </h2>
                <p className="mt-1 text-pretty">{t("dashboard.billing.readOnlyDetail")}</p>
              </StatusBox>
            )}
            {freeEndsAt !== null && (
              <StatusBox variant="warning">
                <h2 className="text-sm font-medium text-foreground">
                  {t("dashboard.billing.freeEnds", { date: formatDate(freeEndsAt) })}
                </h2>
                <p className="mt-1 text-pretty">{t("dashboard.billing.freeEndsDetail")}</p>
              </StatusBox>
            )}
            {showRestrictedNotice && (
              <StatusBox variant="warning">
                <h2 className="text-sm font-medium text-foreground">
                  {t("dashboard.billing.locked")}
                </h2>
                <p className="mt-1 text-pretty">
                  {t("dashboard.billing.restricted", {
                    included: billing.projects.included,
                    count: excessProjects,
                  })}
                </p>
              </StatusBox>
            )}
          </div>
        )}

        {isLoading ? (
          <OverviewSkeleton />
        ) : (
          <>
            <div className={OVERVIEW_GRID}>
              <div className={OVERVIEW_MAIN}>
                {showGetStarted && (
                  <GetStartedCard
                    hasProject={projects.length > 0}
                    hasSecrets={hasSecrets}
                    onDismiss={dismissGetStarted}
                  />
                )}
                {!isNewUser && <ProjectsOverviewCard projects={projects} />}
                <ActivityLogsCard
                  logs={actionLogs}
                  canLoadMore={canLoadMore}
                  isLoadingMore={isLoadingMore}
                  onLoadMore={loadMore}
                  className={isNewUser ? "flex-1 min-[120rem]:col-span-2" : "flex-1"}
                />
              </div>
              <aside
                className="grid min-w-0 gap-px md:grid-cols-2 xl:flex xl:flex-col"
                aria-label={t("dashboard.section.planAndRotation")}
              >
                <PlanCard
                  hasPro={hasPro}
                  planName={billing.planName}
                  terms={billing.isPro ? billing : undefined}
                  trialEndsAt={billing.trialEndsAt}
                  projectsUsed={billing.projects.active}
                  projectsIncluded={billing.projects.included}
                  activeApiKeys={activeApiKeys}
                />
                <RotationCard alerts={rotationAlerts} className="xl:flex-1" />
              </aside>
            </div>

            {!showGetStarted && (
              <>
                <AppsCard />
                <QuickActionsCard />
              </>
            )}

            <section aria-labelledby="machine-access-heading" className="flex flex-col gap-px">
              <div className="bg-background px-5 pt-14 pb-6 sm:px-6">
                <h2 id="machine-access-heading" className="site-heading">
                  {t("dashboard.machine.title")}
                </h2>
              </div>
              <div
                className={`grid gap-px ${!hasPro && apiKeysData.length === 0 ? "md:grid-cols-2" : "min-[120rem]:grid-cols-2"}`}
              >
                <ServiceAccountsCard
                  hasPro={hasPro}
                  projects={ownedUnlocked.map((p) => ({ id: p.id, name: p.name }))}
                />
                <ApiKeysCard
                  apiKeys={apiKeysData}
                  projectNames={Object.fromEntries(
                    projectsData.projects.map((p) => [String(p.id), p.name]),
                  )}
                  hasPro={hasPro}
                />
              </div>
            </section>
          </>
        )}
      </div>
    </>
  );
}
