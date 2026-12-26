"use client";

import { api } from "@repo/backend";
import { useAction } from "convex/react";
import { ArrowRight, Check, ExternalLink } from "lucide-react";
import { useState } from "react";
import { BillingIntervalPicker } from "@/components/billing-interval";
import { DotSpinner } from "@/components/dot-spinner";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useProOffer } from "@/hooks/useProOffer";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { MAX_API_KEYS, type ProTerms } from "@/lib/plans";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { DashboardCard, isMemberPlan, Meter, tone, usePlanLabel } from "./primitives";

interface PlanCardProps {
  hasPro: boolean;
  planName: string;
  /** The terms of the account's own Pro plan. */
  terms?: ProTerms;
  trialEndsAt?: number;
  projectsUsed: number;
  projectsIncluded: number;
  activeApiKeys: number;
}

export function useBillingPortal() {
  const { t } = useI18n();
  const getBillingPortal = useAction(api.user.getBillingPortalUrl);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await getBillingPortal({});
      if (!result.url) throw new Error(t("settings.plan.portalUnavailable"));
      window.location.assign(result.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.plan.portalError"));
      setIsPending(false);
    }
  };

  return { open, isPending, error };
}

export function PlanCard({
  hasPro,
  planName,
  terms,
  trialEndsAt,
  projectsUsed,
  projectsIncluded,
  activeApiKeys,
}: PlanCardProps) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { addOns, proPriceLabel } = useLocalizedPlans(terms);
  const offer = useProOffer();
  const planLabel = usePlanLabel(hasPro, planName);
  const portal = useBillingPortal();
  const checkout = useProCheckout();

  return (
    <DashboardCard
      title={
        hasPro
          ? t("settings.plan.proTitle")
          : planName === "Free"
            ? t("settings.plan.freeTitle")
            : planLabel
      }
      action={
        hasPro && <span className="text-sm tabular-nums text-foreground/65">{proPriceLabel}</span>
      }
    >
      <div className="space-y-5">
        <div className="space-y-4">
          <Meter label={t("settings.plan.projects")} used={projectsUsed} limit={projectsIncluded} />
          {hasPro ? (
            <Meter label={t("settings.apiKeys.title")} used={activeApiKeys} limit={MAX_API_KEYS} />
          ) : null}
        </div>

        {hasPro ? (
          <div className="space-y-2">
            {trialEndsAt !== undefined && (
              <p className="text-sm text-pretty text-foreground/75">
                {t("dashboard.billing.trial", {
                  plan: "Pro",
                  date: formatDate(trialEndsAt),
                  price: proPriceLabel,
                })}
              </p>
            )}
            <button
              type="button"
              onClick={() => void portal.open()}
              disabled={portal.isPending}
              aria-busy={portal.isPending}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-sm ${secondaryButton}`}
            >
              {portal.isPending
                ? t("settings.plan.openingPortal")
                : t("settings.plan.manageBilling")}
              {portal.isPending ? (
                <DotSpinner shape="atom" className="size-4" />
              ) : (
                <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
            </button>
            <p className="text-xs leading-5 text-muted-foreground tabular-nums">
              {t("settings.plan.addOns", { items: addOns.join(" · ") })}
            </p>
            {portal.error && (
              <p role="alert" className={`text-sm wrap-anywhere ${tone.danger}`}>
                {portal.error}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3 border-t border-border pt-4">
            {isMemberPlan(planName) && (
              <p className="text-sm text-pretty text-foreground/75">
                {t("settings.plan.memberDescription", { plan: planLabel })}
              </p>
            )}
            <h3 className="text-sm font-medium">{t("settings.plan.included")}</h3>
            <ul className="space-y-2 text-[13px] leading-5">
              {offer.proFeatures.map((feature) => (
                <li key={feature.id} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
                  <span className="text-foreground/70">
                    <strong className="font-medium text-foreground">{feature.highlight}</strong>
                    {feature.rest}
                  </span>
                </li>
              ))}
            </ul>
            <BillingIntervalPicker offer={offer} />
            <button
              type="button"
              onClick={() => void checkout.startCheckout(offer.interval)}
              disabled={checkout.isPending}
              aria-busy={checkout.isPending}
              className={`group flex w-full items-center justify-center gap-2 px-3 py-2.5 text-sm tabular-nums ${primaryButton}`}
            >
              {checkout.isPending && <DotSpinner shape="atom" />}
              {checkout.isPending ? t("settings.checkout.redirectingToCheckout") : offer.action}
              {!checkout.isPending && (
                <ArrowRight
                  className="size-4 motion-safe:transition-transform rtl:rotate-180 motion-safe:ltr:group-hover:translate-x-0.5 motion-safe:rtl:group-hover:-translate-x-0.5"
                  aria-hidden="true"
                />
              )}
            </button>
            {offer.yearlyNote && (
              <p className="text-xs leading-5 text-muted-foreground">{offer.yearlyNote}</p>
            )}
            {offer.note && <p className="text-xs leading-5 text-muted-foreground">{offer.note}</p>}
            {checkout.error && (
              <p role="alert" className={`text-sm wrap-anywhere ${tone.danger}`}>
                {checkout.error}
              </p>
            )}
          </div>
        )}
      </div>
    </DashboardCard>
  );
}
