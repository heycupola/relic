"use client";

import "./globals.css";
import { useEffect } from "react";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { themeScript } from "@/lib/theme";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled error:", error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>Something went wrong - Relic</title>
        <meta name="robots" content="noindex, nofollow" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-background text-foreground antialiased">
        <main className="site-container flex min-h-dvh items-center justify-center py-10 lg:border-x">
          <div role="alert" className="w-full max-w-md space-y-8">
            <img
              src="/relic-logo-wordmark-dark.svg"
              width="65"
              height="26"
              alt="Relic"
              className="dark:invert"
            />
            <div className="space-y-3">
              <h1 className="text-3xl font-medium tracking-tight">Something went wrong</h1>
              <p className="leading-relaxed text-pretty text-foreground/70">
                This page couldn’t load. Try again or return to the homepage.
              </p>
              {error.digest && (
                <p className="font-mono text-xs wrap-anywhere text-foreground/65">
                  Reference: {error.digest}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={reset}
                className={`min-h-11 px-4 py-2.5 text-sm ${primaryButton}`}
              >
                Try again
              </button>
              {/* Plain anchor: the router may be the thing that failed. */}
              <a
                href="/"
                className={`inline-flex min-h-11 items-center justify-center px-4 py-2.5 text-sm text-center ${secondaryButton}`}
              >
                Go home
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
