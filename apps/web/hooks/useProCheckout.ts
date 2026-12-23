import { api } from "@repo/backend";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { BillingInterval } from "@/lib/plans";
import { trackWebEvent } from "@/lib/posthog";

type CheckoutResult = "redirecting" | "already_pro" | "error";

/** Starts Pro checkout and redirects to Autumn, or reports that the user is already on Pro. */
export function useProCheckout() {
  const { t } = useI18n();
  const getProPlan = useAction(api.user.getProPlan);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startCheckout = useCallback(
    async (interval: BillingInterval): Promise<CheckoutResult> => {
      setIsPending(true);
      setError(null);
      trackWebEvent("web_upgrade_started");

      try {
        const result = await getProPlan({ interval });
        if (result.hasPro) {
          setIsPending(false);
          return "already_pro";
        }
        if (result.checkoutLink) {
          window.location.assign(result.checkoutLink);
          return "redirecting";
        }
        throw new Error(t("settings.checkout.linkError"));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("settings.checkout.startError"));
        setIsPending(false);
        return "error";
      }
    },
    [getProPlan, t],
  );

  return { startCheckout, isPending, error, clearError: () => setError(null) };
}
