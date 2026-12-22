import { useMemo } from "react";
import { useI18n } from "@/lib/i18n";
import {
  EXTRA_COLLABORATOR_PRICE_USD,
  EXTRA_PROJECT_PRICE_USD,
  type PlanFeature,
  PRO_COLLABORATORS_PER_PROJECT,
  PRO_PRICE_USD,
  PRO_PROJECTS,
} from "@/lib/plans";

function money(amount: number): string {
  return `$${amount}`;
}

/** English plan copy from the catalogs, with the same prices and limits as billing. */
export function useLocalizedPlans() {
  const { t } = useI18n();
  return useMemo(() => {
    const proFeatures: PlanFeature[] = [
      {
        id: "sharing",
        highlight: t("plans.sharing"),
        rest: `, ${t("plans.sharingMore", { count: PRO_COLLABORATORS_PER_PROJECT })}`,
      },
      {
        id: "projects",
        highlight: t("plans.projects", { count: PRO_PROJECTS }),
        rest: ` included (${t("plans.projectsMore")})`,
      },
      {
        id: "service-accounts",
        highlight: t("plans.oidc"),
        rest: ` for ${t("plans.oidcMore")}`,
      },
      {
        id: "api-keys",
        highlight: t("plans.api"),
        rest: ` for ${t("plans.apiMore")}`,
      },
      {
        id: "protected-environments",
        highlight: t("plans.protected"),
        rest: ` with ${t("plans.protectedMore")}`,
      },
      {
        id: "sso-scim",
        highlight: t("plans.sso"),
        rest: ` ${t("plans.ssoMore")}`,
      },
      {
        id: "early-access",
        highlight: t("plans.rotation"),
        rest: ` with ${t("plans.rotationMore")}`,
      },
    ];
    return {
      proFeatures,
      addOns: [
        t("plans.projectExtra", { price: money(EXTRA_PROJECT_PRICE_USD) }),
        t("plans.personExtra", { price: money(EXTRA_COLLABORATOR_PRICE_USD) }),
      ],
      proPriceLabel: t("plans.monthly", { price: money(PRO_PRICE_USD) }),
    };
  }, [t]);
}
