"use client";

import { api } from "@repo/backend";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { Check, CheckCircle, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AccountHeading, AccountLink, AccountShell } from "@/components/account-shell";
import { Trans, useI18n, type MessageKey } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { trackWebEvent } from "@/lib/posthog";

type Activation = "pending" | "active" | "delayed" | "signed_out";

const RETRY_DELAYS_MS = [0, 1500, 3000, 6000];

/** Pulls the new plan from Autumn right away instead of waiting for the webhook. */
function usePlanActivation(): Activation {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const refreshMyPlan = useAction(api.billing.refreshMyPlan);
  const [state, setState] = useState<Activation>("pending");

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      setState("signed_out");
      return;
    }

    setState("pending");
    let cancelled = false;
    void (async () => {
      for (const delay of RETRY_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (cancelled) return;
        try {
          if ((await refreshMyPlan({})).hasPro) {
            if (!cancelled) setState("active");
            return;
          }
        } catch {
          // Retried below; the webhook will still activate the plan.
        }
      }
      if (!cancelled) setState("delayed");
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, refreshMyPlan]);

  return state;
}

/** Confirmations faster than this skip the "activating" status entirely, so the page doesn't flicker. */
const PENDING_STATUS_DELAY_MS = 800;

function useShowPendingStatus(activation: Activation) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (activation !== "pending") return;
    const timer = setTimeout(() => setShow(true), PENDING_STATUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activation]);

  return show;
}

const COPY: Record<Activation, { title: MessageKey; subtitle?: MessageKey; status?: MessageKey }> =
  {
    pending: {
      title: "account.subscription.pending.title",
      subtitle: "account.subscription.pending.description",
      status: "account.subscription.pending.status",
    },
    active: {
      title: "account.subscription.active.title",
      status: "account.subscription.active.status",
    },
    delayed: {
      title: "account.subscription.delayed.title",
      subtitle: "account.subscription.delayed.description",
      status: "account.subscription.delayed.status",
    },
    signed_out: {
      title: "account.subscription.signedOut.title",
      subtitle: "account.subscription.signedOut.description",
    },
  };

export default function SubscriptionSuccessPage() {
  const { t } = useI18n();
  const { isAuthenticated } = useConvexAuth();
  const billing = useQuery(api.billing.getBillingOverview, isAuthenticated ? {} : "skip");
  const { proFeatures } = useLocalizedPlans(billing?.isPro ? billing : billing?.offer);
  const activation = usePlanActivation();
  const tracked = useRef(false);
  const copy = COPY[activation];
  const signedOut = activation === "signed_out";
  const showPendingStatus = useShowPendingStatus(activation);
  const isPending = activation === "pending";

  useEffect(() => {
    if (activation !== "active" || tracked.current) return;
    tracked.current = true;
    trackWebEvent("web_subscription_completed");
  }, [activation]);

  return (
    <AccountShell className="max-w-lg">
      <div className="space-y-3">
        <AccountHeading title={t(copy.title)} description={copy.subtitle && t(copy.subtitle)} />
        {copy.status && (
          <p role="status" className="flex min-h-5 items-start gap-2 text-sm text-foreground/75">
            {isPending && !showPendingStatus ? null : (
              <>
                {isPending ? (
                  <LoaderCircle
                    className="mt-0.5 size-4 shrink-0 text-ink motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                ) : activation === "active" ? (
                  <CheckCircle className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
                ) : null}
                <span className="wrap-anywhere">
                  <Trans
                    id={copy.status}
                    values={{ email: <bdi dir="ltr">support@withrelic.com</bdi> }}
                  />
                </span>
              </>
            )}
          </p>
        )}
      </div>

      {activation === "active" && (
        <ul className="space-y-3 border-y border-border py-5 text-sm leading-relaxed">
          {proFeatures.map((feature) => (
            <li key={feature.id} className="flex items-start gap-3">
              <Check className="mt-1 size-4 shrink-0 text-ink" aria-hidden="true" />
              <span className="text-pretty text-foreground/70">
                <strong className="font-medium text-foreground">{feature.highlight}</strong>
                {feature.rest}
              </span>
            </li>
          ))}
        </ul>
      )}

      <AccountLink href={signedOut ? "/login?returnUrl=/dashboard" : "/dashboard"}>
        {signedOut ? t("account.signIn") : t("account.goToDashboard")}
      </AccountLink>
    </AccountShell>
  );
}
