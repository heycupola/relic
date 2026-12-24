"use client";

import { api } from "@repo/backend";
import { useAction, useQuery } from "convex/react";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "@/components/dashboard/organization-shared";
import { DashboardCard, tone } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { ENTERPRISE_FORM_URL } from "@/lib/site";
import { primaryButton, secondaryButton } from "@/lib/styles";

export interface TeamBilling {
  plan: "team" | "enterprise" | null;
  isSubscribed: boolean;
  readOnlyAt: number | null;
  /** When a running trial turns into a paid plan. */
  trialEndsAt: number | null;
  /** The length of the trial this organization would get now, or 0. */
  trialDays: number;
  canStart: boolean;
  canManage: boolean;
  people: number;
  minimumPeople: number;
  pricePerPersonUsd: number;
  monthlyPriceUsd: number;
}

interface OrganizationPlanCardProps {
  billing: TeamBilling;
  isPending: boolean;
  error: string;
  onStart: () => void;
  onManage: () => void;
}

export function OrganizationPlanCard({
  billing,
  isPending,
  error,
  onStart,
  onManage,
}: OrganizationPlanCardProps) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { plan, isSubscribed, readOnlyAt, trialEndsAt, trialDays, canStart, canManage } = billing;
  if (!plan && !canStart && readOnlyAt === null) return null;

  const total = t("org.planTotal", {
    count: Math.max(billing.people, billing.minimumPeople),
    price: `$${billing.monthlyPriceUsd}`,
  });
  const monthlyPrice = t("plans.monthly", { price: `$${billing.monthlyPriceUsd}` });
  const ended =
    readOnlyAt === null
      ? null
      : readOnlyAt > Date.now()
        ? t("org.planEnds", { date: formatDate(readOnlyAt) })
        : t("org.readOnly");

  return (
    <DashboardCard
      title={plan === "enterprise" ? t("common.enterprise") : "Team"}
      description={plan ? undefined : t("org.planOffer")}
      action={
        canManage && canStart ? (
          <button
            type="button"
            onClick={onStart}
            disabled={isPending}
            aria-busy={isPending}
            className={`min-h-11 px-3.5 text-sm ${primaryButton}`}
          >
            {isPending && <DotSpinner shape="atom" inline />}
            {isPending
              ? t("settings.checkout.redirectingToCheckout")
              : trialDays > 0
                ? t("plans.trialStart", { days: trialDays })
                : t("plans.teamStart")}
          </button>
        ) : canManage && isSubscribed ? (
          <button
            type="button"
            onClick={onManage}
            disabled={isPending}
            aria-busy={isPending}
            className={`flex min-h-11 items-center gap-1.5 px-3.5 text-sm ${secondaryButton}`}
          >
            {t(isPending ? "settings.plan.openingPortal" : "settings.plan.manageBilling")}
            {isPending ? (
              <DotSpinner shape="atom" className="size-4" />
            ) : (
              <ExternalLink className="size-3.5" aria-hidden="true" />
            )}
          </button>
        ) : canManage && plan && !isSubscribed ? (
          <a
            href={ENTERPRISE_FORM_URL}
            target="_blank"
            rel="noreferrer"
            className={`flex min-h-11 items-center gap-1.5 px-3.5 text-sm ${secondaryButton}`}
          >
            {t("enterprise.contact")}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : undefined
      }
    >
      <div className="max-w-2xl space-y-1 text-sm text-pretty text-foreground/75">
        {ended && <p className={tone.warning}>{ended}</p>}
        {(isSubscribed || canStart) && (
          <>
            <p className="tabular-nums">{total}</p>
            <p className="text-[13px] leading-5 tabular-nums text-muted-foreground">
              {t("org.planSeats", {
                price: `$${billing.pricePerPersonUsd}`,
                minimum: billing.minimumPeople,
              })}
            </p>
          </>
        )}
        {trialEndsAt !== null && (
          <p>
            {t("dashboard.billing.trial", {
              plan: "Team",
              date: formatDate(trialEndsAt),
              price: monthlyPrice,
            })}
          </p>
        )}
        {canStart && trialDays > 0 && (
          <p>{t("plans.trialNote", { plan: "Team", days: trialDays, price: monthlyPrice })}</p>
        )}
        {plan && !isSubscribed && <p>{t("org.planArranged")}</p>}
        {canStart && !canManage && <p>{t("org.planAskAdmin")}</p>}
        {error && (
          <p role="alert" className={tone.danger}>
            {error}
          </p>
        )}
      </div>
    </DashboardCard>
  );
}

/** Loads the plan of the selected organization and connects the card to checkout and the portal. */
export function OrganizationPlan({ organizationId }: { organizationId: string }) {
  const { t } = useI18n();
  const billing = useQuery(api.organizationBilling.getTeamBilling, { organizationId });
  const startTeam = useAction(api.organizationBilling.startTeam);
  const getPortalUrl = useAction(api.organizationBilling.getTeamPortalUrl);
  const refreshTeam = useAction(api.organizationBilling.refreshMyTeam);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState("");
  const refreshed = useRef(false);

  // Someone coming back from checkout sees the plan without waiting for the webhook.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (refreshed.current || url.searchParams.get("checkout") !== "done") return;
    if (url.searchParams.get("organization") !== organizationId) return;
    refreshed.current = true;
    url.searchParams.delete("checkout");
    window.history.replaceState({}, "", url.toString());
    void refreshTeam({ organizationId }).catch((err: unknown) =>
      setError(errorMessage(err, t("org.actionError"))),
    );
  }, [organizationId, refreshTeam, t]);

  const open = async (load: () => Promise<{ url: string | null }>, missing?: string) => {
    setIsPending(true);
    setError("");
    try {
      const { url } = await load();
      if (url) {
        window.location.assign(url);
        return;
      }
      if (missing) setError(missing);
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
    }
    setIsPending(false);
  };

  if (!billing) return null;
  return (
    <OrganizationPlanCard
      billing={billing}
      isPending={isPending}
      error={error}
      onStart={() => void open(() => startTeam({ organizationId }))}
      onManage={() =>
        void open(() => getPortalUrl({ organizationId }), t("settings.plan.portalUnavailable"))
      }
    />
  );
}
