"use client";

import { api } from "@repo/backend";
import { useConvexAuth, useQuery } from "convex/react";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { FREE_PRICE_USD, FREE_PROJECTS, PRO_PRICE_USD } from "@/lib/plans";
import { ENTERPRISE_URL } from "@/lib/site";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { ArrowLink } from "./arrow-link";
import { SectionHead } from "./section-head";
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
      <span className="font-display text-6xl tracking-[-0.045em] tabular-nums [font-stretch:112%] [font-weight:480]">
        ${amount}
      </span>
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
    <SectionWrapper id="pricing" label={t("common.pricing")} className="pt-28 lg:pt-44">
      <div className="site-container">
        <SectionHead
          title={t("common.pricing")}
          aside={<ArrowLink href={ENTERPRISE_URL}>{t("common.enterprise")}</ArrowLink>}
        />
        <div className="mt-8 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:mt-12">
          <article
            aria-labelledby="plan-free"
            className="panel flex flex-col gap-8 rounded-[1.75rem] p-6 sm:p-9"
          >
            <div className="space-y-4">
              <h3 id="plan-free" className="text-lg font-medium">
                {t("common.free")}
              </h3>
              <Price amount={FREE_PRICE_USD} />
            </div>
            {!hasPro && (
              <button
                type="button"
                onClick={handleFreeClick}
                disabled={isLoading}
                className={`h-12 text-[0.9375rem] font-medium ${secondaryButton}`}
              >
                {isLoading ? t("common.loading") : t("plans.freeStart")}
              </button>
            )}
            <ul className="flex-1 space-y-3.5 text-[0.9375rem] text-foreground/80">
              {freeFeatures.map((feature) => (
                <Feature key={feature}>{feature}</Feature>
              ))}
            </ul>
            <p className="text-sm leading-relaxed text-muted-foreground">{t("plans.freeNote")}</p>
          </article>
          <article
            aria-labelledby="plan-pro"
            className="dark stage stage-glow flex flex-col gap-8 rounded-[1.75rem] p-6 sm:p-9"
          >
            <div className="space-y-4">
              <h3 id="plan-pro" className="text-lg font-medium">
                Pro
              </h3>
              <Price amount={PRO_PRICE_USD} />
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void handleProClick()}
                disabled={isLoading || hasPro || checkout.isPending}
                aria-busy={checkout.isPending}
                className={`h-12 w-full text-[0.9375rem] ${primaryButton}`}
              >
                {proButtonText}
              </button>
              {checkout.error && (
                <p role="alert" className="text-xs text-red-400">
                  {checkout.error}
                </p>
              )}
            </div>
            <ul className="grid flex-1 content-start gap-x-8 gap-y-3.5 text-[0.9375rem] text-foreground/80 lg:grid-cols-2">
              <Feature>{t("plans.included")}</Feature>
              {plans.proFeatures.map((feature) => (
                <Feature key={feature.id}>
                  <span className="font-medium text-foreground">{feature.highlight}</span>
                  {feature.rest}
                </Feature>
              ))}
            </ul>
            <ul className="flex flex-wrap gap-x-6 gap-y-1 border-t border-white/10 pt-5 text-sm text-muted-foreground tabular-nums">
              {plans.addOns.map((addOn) => (
                <li key={addOn}>{addOn}</li>
              ))}
            </ul>
          </article>
        </div>
      </div>
    </SectionWrapper>
  );
}
