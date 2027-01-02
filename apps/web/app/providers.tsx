"use client";

import { type AuthClient, ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { api } from "@repo/backend";
import { ConvexReactClient, useQuery } from "convex/react";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { AnalyticsConsentBanner, useCookieConsent } from "@/components/analytics-consent";
import { authClient } from "@/lib/auth";
import { UNLOCK_DEVICE_PATH } from "@/lib/device-code-link";
import { splitLocalePath } from "@/lib/i18n/locales";
import { discardPendingEvents, initPostHog } from "@/lib/posthog";
import { watchTheme } from "@/lib/theme";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

if (!convexUrl) {
  throw new Error("NEXT_PUBLIC_CONVEX_URL is required");
}

const convex = new ConvexReactClient(convexUrl, {
  expectAuth: true,
});

export function PostHogProvider({ children }: { children: ReactNode }) {
  const { ready, region, consentState, accept, reject } = useCookieConsent();

  useEffect(() => {
    if (!ready) return;
    if (region === "eu") {
      if (consentState === "accepted") initPostHog("full");
      else if (consentState === "rejected") discardPendingEvents();
      return;
    }
    // Without a geo cookie (e.g. local dev) analytics stays cookieless.
    initPostHog(region === "other" ? "full" : "anonymous");
  }, [ready, region, consentState]);

  return (
    <>
      {children}
      {ready && region === "eu" && consentState === null && (
        <AnalyticsConsentBanner onAccept={accept} onReject={reject} />
      )}
    </>
  );
}

/** Legal pages stay reachable so users can read them before finishing onboarding. */
const ONBOARDING_GATED_PATHS = ["/dashboard"];

function OnboardingGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userData = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");

  useEffect(() => {
    if (!session?.user) return;
    if (userData === undefined) return;
    // A waiting terminal opens this page, and its request expires after ten minutes.
    if (pathname === UNLOCK_DEVICE_PATH) return;
    // The home page is gated at the address of every language, such as /de.
    const isGatedPath =
      splitLocalePath(pathname).path === "/" ||
      ONBOARDING_GATED_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    if (!isGatedPath) return;
    if (userData.hasCompletedOnboarding === false) {
      router.replace("/onboarding");
    }
  }, [session, userData, pathname, router]);

  return null;
}

// @convex-dev/better-auth 0.12 types its AuthClient against an older better-auth client shape.
export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexBetterAuthProvider client={convex} authClient={authClient as unknown as AuthClient}>
      <OnboardingGuard />
      {children}
    </ConvexBetterAuthProvider>
  );
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(watchTheme, []);
  return <>{children}</>;
}
