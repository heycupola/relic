import { useMemo } from "react";
import { useI18n } from "@/lib/i18n";
import {
  EXTRA_COLLABORATOR_PRICE_USD,
  EXTRA_PROJECT_PRICE_USD,
  type PlanFeature,
  PRO_ON_SALE,
  type ProTerms,
} from "@/lib/plans";

function money(amount: number): string {
  return `$${amount}`;
}

/** Plan copy in the reader's language. Pass the terms of an account to describe its own plan. */
export function useLocalizedPlans({ priceUsd, limits, interval }: ProTerms = PRO_ON_SALE) {
  const { t } = useI18n();
  return useMemo(() => {
    const proFeatures: PlanFeature[] = [
      {
        id: "sharing",
        highlight: t("plans.sharing"),
        rest: t("plans.sharingMore", { count: limits.includedSharesPerProject }),
      },
      {
        id: "projects",
        highlight: t("plans.projects", { count: limits.includedProjects }),
        rest: t("plans.projectsMore"),
      },
      {
        id: "service-accounts",
        highlight: t("plans.oidc"),
        rest: t("plans.oidcMore"),
      },
      {
        id: "api-keys",
        highlight: t("plans.api"),
        rest: t("plans.apiMore"),
      },
      {
        id: "protected-environments",
        highlight: t("plans.protected"),
        rest: t("plans.protectedMore"),
      },
      ...(limits.sso
        ? [{ id: "sso-scim", highlight: t("plans.sso"), rest: t("plans.ssoMore") }]
        : []),
      {
        id: "early-access",
        highlight: t("plans.rotation"),
        rest: t("plans.rotationMore"),
      },
    ];
    return {
      proFeatures,
      addOns: [
        t("plans.projectExtra", { price: money(EXTRA_PROJECT_PRICE_USD) }),
        ...(limits.canPurchaseShares
          ? [t("plans.personExtra", { price: money(EXTRA_COLLABORATOR_PRICE_USD) })]
          : []),
      ],
      proPriceLabel: t(interval === "year" ? "plans.yearly" : "plans.monthly", {
        price: money(priceUsd),
      }),
    };
  }, [t, priceUsd, limits, interval]);
}
