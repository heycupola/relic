"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { getCookieValue } from "@/lib/cookies";
import { useI18n } from "@/lib/i18n";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";

const CONSENT_KEY = "relic-cookie-consent";

export type ConsentState = "accepted" | "rejected" | null;
export type ConsentRegion = "eu" | "other" | "unknown";

function getStoredConsent(): ConsentState {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    if (value === "accepted" || value === "rejected") return value;
  } catch {
    // Storage can be unavailable (private mode, blocked cookies).
  }
  return null;
}

function storeConsent(value: Exclude<ConsentState, null>) {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch {
    // Consent then only lasts for this page view.
  }
}

/** `ready` stays false until the `relic-geo` cookie set by `proxy.ts` has been read. */
export function useCookieConsent(): {
  ready: boolean;
  region: ConsentRegion;
  consentState: ConsentState;
  accept: () => void;
  reject: () => void;
} {
  const [ready, setReady] = useState(false);
  const [region, setRegion] = useState<ConsentRegion>("unknown");
  const [consentState, setConsentState] = useState<ConsentState>(null);

  useEffect(() => {
    const geo = getCookieValue("relic-geo");
    setRegion(geo === "eu" ? "eu" : geo === "other" ? "other" : "unknown");
    setConsentState(getStoredConsent());
    setReady(true);
  }, []);

  const accept = useCallback(() => {
    storeConsent("accepted");
    setConsentState("accepted");
  }, []);

  const reject = useCallback(() => {
    storeConsent("rejected");
    setConsentState("rejected");
  }, []);

  return { ready, region, consentState, accept, reject };
}

interface AnalyticsConsentBannerProps {
  onAccept: () => void;
  onReject: () => void;
}

export function AnalyticsConsentBanner({ onAccept, onReject }: AnalyticsConsentBannerProps) {
  const { t } = useI18n();
  const titleId = useId();
  const descriptionId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-border bg-background pb-[env(safe-area-inset-bottom)]"
    >
      <div className="site-container py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <h2 id={titleId} className="text-sm font-medium text-foreground">
              {t("common.analytics")}
            </h2>
            <p
              id={descriptionId}
              className="text-xs text-muted-foreground leading-relaxed text-pretty sm:text-sm"
            >
              {t("common.consent")}{" "}
              <Link
                href="/privacy-policy"
                className={`underline underline-offset-4 text-foreground ${focusRing}`}
              >
                {t("common.privacyPolicy")}
              </Link>
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={onReject}
              className={`min-h-11 flex-1 px-4 py-2 text-sm sm:flex-none ${secondaryButton}`}
            >
              {t("common.reject")}
            </button>
            <button
              type="button"
              onClick={onAccept}
              className={`min-h-11 flex-1 px-4 py-2 text-sm sm:flex-none ${primaryButton}`}
            >
              {t("common.accept")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
