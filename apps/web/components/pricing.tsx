"use client";

import { api } from "@repo/backend";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowUpRight, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { FREE_PRICE_USD, FREE_PROJECTS, PRO_PRICE_USD } from "@/lib/plans";
import { ENTERPRISE_URL } from "@/lib/site";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const UPGRADE_LOGIN_URL = `/login?returnUrl=${encodeURIComponent("/dashboard?action=upgrade")}`;

function Feature({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <Check className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

function Price({ amount }: { amount: number }) {
  const { t } = useI18n();
  return (
    <p className="flex items-baseline gap-1.5">
      <span className="text-3xl font-medium tracking-tight tabular-nums">${amount}</span>
      <span className="text-sm text-foreground/60">{t("plans.period")}</span>
    </p>
  );
}

export function Pricing() {
  const { t } = useI18n();
  const router = useRouter();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const userData = useQuery(api.user.getCurrentUser, isAuthenticated ? {} : "skip");
  const checkout = useProCheckout();
  const plans = useLocalizedPlans();

  const hasPro = userData?.hasPro ?? false;

  const handleFreeClick = () => {
    if (isLoading) return;
    router.push(isAuthenticated ? "/dashboard" : "/login?returnUrl=/dashboard");
  };

  const handleProClick = async () => {
    if (isLoading || hasPro) return;
    if (!isAuthenticated) {
      router.push(UPGRADE_LOGIN_URL);
      return;
    }
    if ((await checkout.startCheckout()) === "already_pro") router.push("/dashboard");
  };

  const proButtonText = (() => {
    if (isLoading) return t("common.loading");
    if (checkout.isPending) return t("settings.checkout.redirectingToCheckout");
    if (hasPro) return t("plans.current");
    if (!isAuthenticated) return t("plans.proStart");
    return t("plans.upgrade");
  })();

  const freeFeatures = [
    t("plans.project", { count: FREE_PROJECTS }),
    t("plans.encryption"),
    t("plans.extension"),
    t("plans.mcp"),
    t("plans.sync"),
    t("plans.guard"),
  ];

  return (
    <SectionWrapper label={t("common.pricing")} id="pricing">
      <div className="site-container py-12 sm:py-16">
        <div className="flex items-center justify-between">
          <h2 className="site-heading">{t("common.pricing")}</h2>
          <a
            href={ENTERPRISE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("common.enterprise")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <div className="mt-6 grid divide-y divide-border border border-border md:grid-cols-2 md:divide-x md:divide-y-0">
          <article aria-labelledby="plan-free" className="flex flex-col gap-6 p-5 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <h3 id="plan-free" className="text-xl font-medium tracking-tight">
                {t("common.free")}
              </h3>
              <Price amount={FREE_PRICE_USD} />
            </div>
            <ul className="flex-1 space-y-3 text-sm text-foreground/75">
              {freeFeatures.map((feature) => (
                <Feature key={feature}>{feature}</Feature>
              ))}
            </ul>
            <p className="text-sm text-foreground/60">{t("plans.freeNote")}</p>
            {!hasPro && (
              <button
                type="button"
                onClick={handleFreeClick}
                disabled={isLoading}
                className={`h-11 text-sm font-medium ${secondaryButton}`}
              >
                {isLoading ? t("common.loading") : t("plans.freeStart")}
              </button>
            )}
          </article>
          <article
            aria-labelledby="plan-pro"
            className="flex flex-col gap-6 bg-muted/20 p-5 sm:p-7"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 id="plan-pro" className="text-xl font-medium tracking-tight">
                Pro
              </h3>
              <Price amount={PRO_PRICE_USD} />
            </div>
            <ul className="flex-1 space-y-3 text-sm text-foreground/75">
              <Feature>{t("plans.included")}</Feature>
              {plans.proFeatures.map((feature) => (
                <Feature key={feature.id}>
                  {feature.highlight}
                  {feature.rest}
                </Feature>
              ))}
            </ul>
            <ul className="text-sm text-foreground/60 tabular-nums">
              {plans.addOns.map((addOn) => (
                <li key={addOn}>{addOn}</li>
              ))}
            </ul>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void handleProClick()}
                disabled={isLoading || hasPro || checkout.isPending}
                aria-busy={checkout.isPending}
                className={`h-11 w-full text-sm ${primaryButton}`}
              >
                {proButtonText}
              </button>
              {checkout.error && (
                <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                  {checkout.error}
                </p>
              )}
            </div>
          </article>
        </div>
      </div>
    </SectionWrapper>
  );
}
