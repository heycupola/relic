"use client";

import { Check } from "lucide-react";
import { useId } from "react";
import { BillingIntervalPicker } from "@/components/billing-interval";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useProOffer } from "@/hooks/useProOffer";
import { useI18n } from "@/lib/i18n";
import { planFeatureText } from "@/lib/plans";
import { primaryButton, secondaryButton } from "@/lib/styles";

interface UpgradeToProDialogProps {
  open: boolean;
  onClose: () => void;
}

export function UpgradeToProDialog({ open, onClose }: UpgradeToProDialogProps) {
  const { t } = useI18n();
  const offer = useProOffer();
  const { startCheckout, isPending, error, clearError } = useProCheckout();
  const titleId = useId();

  const handleClose = () => {
    if (isPending) return;
    clearError();
    onClose();
  };

  const handleUpgrade = async () => {
    if ((await startCheckout(offer.interval)) === "already_pro") onClose();
  };

  return (
    <Dialog open={open} onClose={handleClose} labelledBy={titleId} closeOnBackdrop={!isPending}>
      <div className="space-y-5 p-5">
        <div className="space-y-2">
          <h2 id={titleId} className="text-lg font-medium tracking-tight">
            {t("settings.upgrade.title")}
          </h2>
          <p className="text-sm text-foreground/70 leading-relaxed text-pretty">
            {t("settings.upgrade.description")}
          </p>
        </div>

        <div className="space-y-3 border-y border-border py-4 text-sm">
          <ul className="space-y-2">
            {offer.proFeatures.map((feature) => (
              <li key={feature.id} className="flex items-start gap-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
                <span className="text-foreground/75">{planFeatureText(feature)}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] leading-5 tabular-nums text-foreground/65">
            {t("settings.upgrade.addOns", { items: offer.addOns.join(" · ") })}
          </p>
        </div>

        {(offer.hasYearly || offer.note) && (
          <div className="space-y-2 text-[13px] leading-5 text-foreground/65">
            <BillingIntervalPicker offer={offer} />
            {offer.yearlyNote && <p>{offer.yearlyNote}</p>}
            {offer.note && <p>{offer.note}</p>}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={handleClose}
            disabled={isPending}
            className={`px-5 py-2.5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={handleUpgrade}
            disabled={isPending}
            aria-busy={isPending}
            className={`flex-1 p-2.5 text-sm tabular-nums ${primaryButton}`}
          >
            {isPending && <DotSpinner shape="atom" inline />}
            {isPending ? t("settings.checkout.redirecting") : offer.action}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
