"use client";

import { api } from "@repo/backend";
import { useConvexAuth, useQuery } from "convex/react";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { DotSpinner } from "@/components/dot-spinner";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useProOffer } from "@/hooks/useProOffer";
import { useI18n } from "@/lib/i18n";
import { PRO_TRIAL_DAYS, TEAM_MIN_PEOPLE, TEAM_PRICE_PER_PERSON_USD } from "@/lib/plans";
import { ENTERPRISE_PATH } from "@/lib/site";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { BillingIntervalPicker } from "./billing-interval";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const TEAM_PATH = "/dashboard/organization";

function Feature({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <Check className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

function Price({ amount, period }: { amount: number; period: string }) {
  return (
    <p className="flex items-baseline gap-1.5">
      <span className="text-3xl font-medium tracking-tight tabular-nums">${amount}</span>
      <span className="text-sm text-foreground/60">{period}</span>
    </p>
  );
}

export function Pricing() {
  const { t } = useI18n();
  const router = useRouter();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const userData = useQuery(api.user.getCurrentUser, isAuthenticated ? {} : "skip");
  const checkout = useProCheckout();
  const offer = useProOffer();

  const hasPro = userData?.hasPro ?? false;

  const handleProClick = async () => {
    if (isLoading || hasPro) return;
    if (!isAuthenticated) {
      const upgradePath = `/dashboard?action=upgrade&billing=${offer.interval}`;
      router.push(`/login?returnUrl=${encodeURIComponent(upgradePath)}`);
      return;
    }
    if ((await checkout.startCheckout(offer.interval)) === "already_pro") router.push("/dashboard");
  };

  const handleTeamClick = () => {
    if (isLoading) return;
    router.push(isAuthenticated ? TEAM_PATH : `/login?returnUrl=${encodeURIComponent(TEAM_PATH)}`);
  };

  const proButtonText = (() => {
    if (isLoading) return t("common.loading");
    if (checkout.isPending) return t("settings.checkout.redirectingToCheckout");
    if (hasPro) return t("plans.current");
    return offer.action;
  })();

  return (
    <SectionWrapper label={t("common.pricing")} id="pricing">
      <div className="site-container">
        <SectionHead title={t("common.pricing")}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <BillingIntervalPicker offer={offer} />
            <SectionLink href={ENTERPRISE_PATH}>{t("common.enterprise")}</SectionLink>
          </div>
        </SectionHead>
      </div>
      <div className="mx-auto w-full max-w-5xl">
        {/* The cards share their rows, so the buttons line up however long the text above them is. */}
        <div className="grid divide-y divide-border border-t border-border md:grid-cols-2 md:grid-rows-[auto_1fr_auto_auto] md:divide-x md:divide-y-0">
          <article
            aria-labelledby="plan-pro"
            className="grid gap-6 bg-muted/20 px-5 py-7 sm:p-8 md:row-span-4 md:grid-rows-subgrid lg:ps-12"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="plan-pro" className="text-xl font-medium tracking-tight">
                Pro
              </h3>
              <Price
                amount={offer.priceUsd}
                period={t(offer.interval === "year" ? "plans.periodYear" : "plans.period")}
              />
            </div>
            <ul className="space-y-3 text-sm text-foreground/75">
              {offer.proFeatures.map((feature) => (
                <Feature key={feature.id}>
                  {feature.highlight}
                  {feature.rest}
                </Feature>
              ))}
              <Feature>{t("plans.encryption")}</Feature>
              <Feature>{t("plans.extension")}</Feature>
              <Feature>{t("plans.mcp")}</Feature>
              <Feature>{t("plans.sync")}</Feature>
              <Feature>{t("plans.guard")}</Feature>
            </ul>
            <div className="space-y-1 text-sm text-foreground/60 tabular-nums">
              {offer.yearlyNote && <p>{offer.yearlyNote}</p>}
              {offer.addOns.map((addOn) => (
                <p key={addOn}>{addOn}</p>
              ))}
              {!hasPro && offer.note && <p>{offer.note}</p>}
              {checkout.error && (
                <p role="alert" className="text-red-700 dark:text-red-400">
                  {checkout.error}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleProClick()}
              disabled={isLoading || hasPro || checkout.isPending}
              aria-busy={checkout.isPending}
              className={`h-11 text-sm ${primaryButton}`}
            >
              {checkout.isPending && <DotSpinner shape="atom" inline />}
              {proButtonText}
            </button>
          </article>
          <article
            aria-labelledby="plan-team"
            className="grid gap-6 px-5 py-7 sm:p-8 md:row-span-4 md:grid-rows-subgrid lg:pe-12"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="plan-team" className="text-xl font-medium tracking-tight">
                Team
              </h3>
              <Price amount={TEAM_PRICE_PER_PERSON_USD} period={t("plans.perPerson")} />
            </div>
            <ul className="space-y-3 text-sm text-foreground/75">
              <Feature>{t("plans.everythingPro")}</Feature>
              <Feature>{t("plans.sharedProjects")}</Feature>
              <Feature>{t("plans.roles")}</Feature>
              <Feature>{t("plans.sso")} (SAML 2.0, OIDC, Okta, Entra ID)</Feature>
            </ul>
            <div className="space-y-1 text-sm text-foreground/60 tabular-nums">
              <p>{t("plans.teamMinimum", { count: TEAM_MIN_PEOPLE })}</p>
              <p>
                {t("plans.trialNote", {
                  plan: "Team",
                  days: PRO_TRIAL_DAYS,
                  price: `$${TEAM_PRICE_PER_PERSON_USD} ${t("plans.perPerson")}`,
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={handleTeamClick}
              disabled={isLoading}
              className={`h-11 text-sm font-medium ${secondaryButton}`}
            >
              {isLoading ? t("common.loading") : t("plans.teamStart")}
            </button>
          </article>
        </div>
      </div>
    </SectionWrapper>
  );
}
