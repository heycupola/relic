import { api } from "@repo/backend";
import { useConvexAuth, useQuery } from "convex/react";
import { useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { PRO_ON_SALE } from "@/lib/plans";

/** What the signed-in account gets if it starts Pro now, and how to say it. */
export function useProOffer() {
  const { t } = useI18n();
  const { isAuthenticated } = useConvexAuth();
  const billing = useQuery(api.billing.getBillingOverview, isAuthenticated ? {} : "skip");
  const plans = useLocalizedPlans(billing?.offer ?? PRO_ON_SALE);
  const trialDays = billing?.offer?.trialDays ?? 0;

  return {
    ...plans,
    action:
      trialDays > 0
        ? t("plans.trialStart", { days: trialDays })
        : t("settings.plan.upgrade", { price: plans.proPriceLabel }),
    note:
      trialDays > 0
        ? t("plans.trialNote", { days: trialDays, price: plans.proPriceLabel })
        : undefined,
  };
}
