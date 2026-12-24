"use client";

import { SegmentedTabs } from "@/components/dashboard/primitives";
import type { useProOffer } from "@/hooks/useProOffer";
import { useI18n } from "@/lib/i18n";

/** Monthly or yearly payment for Pro. Hidden when the plan on sale has no yearly price. */
export function BillingIntervalPicker({ offer }: { offer: ReturnType<typeof useProOffer> }) {
  const { t } = useI18n();
  if (!offer.hasYearly) return null;

  return (
    <SegmentedTabs
      label={t("plans.billingPeriod")}
      value={offer.interval}
      onChange={offer.setInterval}
      options={[
        { value: "month", label: t("plans.payMonthly") },
        { value: "year", label: t("plans.payYearly") },
      ]}
    />
  );
}
