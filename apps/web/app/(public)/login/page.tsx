"use client";

import { Fingerprint, LoaderCircle } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthFooter } from "@/components/auth-footer";
import { GoogleIcon } from "@/components/icons/google-icon";
import { OAuthButton } from "@/components/oauth-button";
import { authClient } from "@/lib/auth";
import { passkeyMessage, usePasskeySupport } from "@/lib/passkeys";
import { trackWebEvent } from "@/lib/posthog";
import { authHeadingStyle } from "@/lib/styles";
import { getSafeReturnPath } from "@/lib/url";

type LoginMethod = "google" | "github" | "passkey";

export default function LoginPage() {
  const searchParams = useSearchParams();
  const returnUrl = searchParams.get("returnUrl");
  const [pending, setPending] = useState<LoginMethod | null>(null);
  const passkeysSupported = usePasskeySupport();
  const [error, setError] = useState<string | null>(null);
  const [lastMethod, setLastMethod] = useState<string | null>(null);

  useEffect(() => {
    setLastMethod(authClient.getLastUsedLoginMethod());
  }, []);

  const callbackURL = getSafeReturnPath(returnUrl) ?? "/dashboard";

  const signIn = async (provider: LoginMethod) => {
    if (pending) return;
    setPending(provider);
    setError(null);
    trackWebEvent("web_login_started", { provider });
    try {
      if (provider === "passkey") {
        const result = await authClient.signIn.passkey();
        if (result.error || !result.data?.session || !result.data.user) throw result.error;
        // Load the fresh session for the dashboard or the existing CLI approval screen.
        window.location.replace(callbackURL);
        return;
      }
      const result = await authClient.signIn.social({ provider, callbackURL });
      if (result.error) throw new Error(result.error.message);
    } catch (err) {
      trackWebEvent("web_login_failed", { provider });
      setError(
        provider === "passkey"
          ? passkeyMessage(err, "sign-in")
          : "Sign-in didn't go through. Please try again.",
      );
      setPending(null);
    }
  };

  return (
    <div className="min-h-dvh bg-background text-foreground flex items-center justify-center">
      <div className="w-full max-w-md px-4 py-10 sm:px-6 sm:py-16">
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-6">
            <Link
              href="/"
              className="flex w-fit items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
            >
              <Image
                src="/relic-logo-dark.svg"
                alt="Relic"
                width={40}
                height={40}
                className="h-10 w-auto dark:hidden"
              />
              <Image
                src="/relic-logo-light.svg"
                alt="Relic"
                width={40}
                height={40}
                className="h-10 w-auto hidden dark:block"
              />
            </Link>

            <h1 className="text-2xl font-medium text-foreground" style={authHeadingStyle}>
              Sign in to Relic
            </h1>
          </div>

          <div className="w-full space-y-3">
            <OAuthButton
              provider="google"
              icon={<GoogleIcon />}
              onClick={() => void signIn("google")}
              disabled={pending !== null}
              busy={pending === "google"}
              lastUsed={lastMethod === "google"}
            >
              Continue with Google
            </OAuthButton>

            <OAuthButton
              provider="github"
              icon={
                <>
                  <Image
                    src="/github-logo-dark.svg"
                    alt=""
                    width={20}
                    height={20}
                    className="w-5 h-5 dark:hidden"
                  />
                  <Image
                    src="/github-logo.svg"
                    alt=""
                    width={20}
                    height={20}
                    className="w-5 h-5 hidden dark:block"
                  />
                </>
              }
              onClick={() => void signIn("github")}
              disabled={pending !== null}
              busy={pending === "github"}
              lastUsed={lastMethod === "github"}
            >
              Continue with GitHub
            </OAuthButton>
            {passkeysSupported && (
              <OAuthButton
                provider="passkey"
                icon={
                  pending === "passkey" ? (
                    <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <Fingerprint className="size-5" aria-hidden="true" />
                  )
                }
                onClick={() => void signIn("passkey")}
                disabled={pending !== null}
                busy={pending === "passkey"}
                lastUsed={pending !== "passkey" && lastMethod === "passkey"}
              >
                {pending === "passkey" ? "Waiting for device…" : "Continue with passkey"}
              </OAuthButton>
            )}
            {passkeysSupported === false && lastMethod === "passkey" && (
              <p role="status" className="text-sm text-muted-foreground">
                Passkeys aren’t available in this browser. Use your linked sign-in method.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {error}
              </p>
            )}
          </div>

          <AuthFooter />
        </div>
      </div>
    </div>
  );
}
