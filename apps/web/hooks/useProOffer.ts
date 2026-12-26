import { api } from "@repo/backend";
import { useConvexAuth, useQuery } from "convex/react";
import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import {
  type BillingInterval,
  PRO_ON_SALE,
  PRO_TRIAL_DAYS,
  PRO_YEARLY_PRICE_USD,
} from "@/lib/plans";

const PUBLIC_OFFER = {
  ...PRO_ON_SALE,
  yearlyPriceUsd: PRO_YEARLY_PRICE_USD,
  trialDays: PRO_TRIAL_DAYS,
};

/** What this person gets if they start Pro now, for the billing interval they picked. */
export function useProOffer() {
  const { t } = useI18n();
  const { isAuthenticated } = useConvexAuth();
  const [picked, setInterval] = useState<BillingInterval>("month");
  const billing = useQuery(api.billing.getBillingOverview, isAuthenticated ? {} : "skip");
  const { limits, priceUsd, trialDays, yearlyPriceUsd } = billing?.offer ?? PUBLIC_OFFER;

  const hasYearly = yearlyPriceUsd != null;
  const interval: BillingInterval = hasYearly ? picked : "month";
  const price = interval === "year" && hasYearly ? yearlyPriceUsd : priceUsd;
  const plans = useLocalizedPlans({ limits, priceUsd: price, interval });

  return {
    ...plans,
    limits,
    trialDays,
    hasYearly,
    interval,
    setInterval,
    priceUsd: price,
    /** The price of each interval, whichever one is picked. */
    prices: { month: priceUsd, year: yearlyPriceUsd },
    /** How much less a year costs when it is paid at once, in percent. */
    yearlySaving: hasYearly ? Math.round((1 - yearlyPriceUsd / (priceUsd * 12)) * 100) : 0,
    /** What a yearly payment comes to per month. */
    yearlyNote:
      interval === "year"
        ? t("plans.yearlyNote", { price: `$${Number((price / 12).toFixed(2))}` })
        : undefined,
    action:
      trialDays > 0
        ? t("plans.trialStart", { days: trialDays })
        : t("settings.plan.upgrade", { price: plans.proPriceLabel }),
    note:
      trialDays > 0
        ? t("plans.trialNote", { plan: "Pro", days: trialDays, price: plans.proPriceLabel })
        : undefined,
  };
}
