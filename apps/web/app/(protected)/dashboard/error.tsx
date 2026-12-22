"use client";

import { useEffect } from "react";
import { Trans, useI18n } from "@/lib/i18n";
import { primaryButton, secondaryButton } from "@/lib/styles";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    console.error("Dashboard error:", error);
  }, [error]);

  return (
    <section
      role="alert"
      aria-labelledby="dashboard-error-heading"
      className="px-5 sm:px-8 site-enter max-w-xl space-y-6 py-12"
    >
      <div className="space-y-2">
        <h1 id="dashboard-error-heading" className="site-heading">
          {t("dashboard.error.title")}
        </h1>
        <p className="text-pretty text-foreground/65">{t("dashboard.error.description")}</p>
        {error.digest && (
          <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
            <Trans
              id="dashboard.error.reference"
              values={{ digest: <bdi dir="ltr">{error.digest}</bdi> }}
            />
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={reset}
          className={`min-h-11 px-4 py-2.5 text-sm ${primaryButton}`}
        >
          {t("dashboard.error.retry")}
        </button>
        <a
          href="mailto:support@withrelic.com"
          className={`inline-flex min-h-11 items-center px-4 py-2.5 text-sm ${secondaryButton}`}
        >
          {t("dashboard.error.contact")}
        </a>
      </div>
    </section>
  );
}
