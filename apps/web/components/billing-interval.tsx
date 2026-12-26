"use client";

import { SegmentedTabs } from "@/components/dashboard/primitives";
import type { useProOffer } from "@/hooks/useProOffer";
import { useI18n } from "@/lib/i18n";

interface BillingIntervalPickerProps {
  offer: ReturnType<typeof useProOffer>;
  /** Shows next to "Yearly" how much less it costs. */
  showSaving?: boolean;
}

/** Monthly or yearly payment for Pro. Hidden when the plan on sale has no yearly price. */
export function BillingIntervalPicker({ offer, showSaving = false }: BillingIntervalPickerProps) {
  const { t } = useI18n();
  if (!offer.hasYearly) return null;

  return (
    <SegmentedTabs
      label={t("plans.billingPeriod")}
      value={offer.interval}
      onChange={offer.setInterval}
      options={[
        { value: "month", label: t("plans.payMonthly") },
        {
          value: "year",
          label: t("plans.payYearly"),
          // The saving reads left to right in every language, as the prices do.
          count:
            showSaving && offer.yearlySaving > 0
              ? `\u2066−${offer.yearlySaving}%\u2069`
              : undefined,
        },
      ]}
    />
  );
}
