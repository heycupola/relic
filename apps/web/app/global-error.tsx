"use client";

import "./globals.css";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { themeScript } from "@/lib/theme";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    console.error("Unhandled error:", error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>{t("common.error")} - Relic</title>
        <meta name="robots" content="noindex, nofollow" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-background text-foreground antialiased">
        <main className="site-container flex min-h-dvh items-center justify-center py-10">
          <div role="alert" className="w-full max-w-md space-y-8">
            <img
              src="/relic-lockup-dark.svg"
              width="98"
              height="28"
              alt="Relic"
              className="dark:invert"
            />
            <div className="space-y-3">
              <h1 className="font-display text-4xl leading-[1.06] tracking-[-0.035em] [font-weight:480]">
                {t("common.error")}
              </h1>
              <p className="leading-relaxed text-pretty text-foreground/70">
                {t("common.errorDescription")}
              </p>
              {error.digest && (
                <p className="font-mono text-xs wrap-anywhere text-foreground/65">
                  {t("common.reference", { id: error.digest })}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={reset}
                className={`min-h-11 px-4 py-2.5 text-sm ${primaryButton}`}
              >
                {t("common.retry")}
              </button>
              {/* Plain anchor: the router may be the thing that failed. */}
              <a
                href="/"
                className={`inline-flex min-h-11 items-center justify-center px-4 py-2.5 text-sm text-center ${secondaryButton}`}
              >
                {t("common.goHome")}
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
