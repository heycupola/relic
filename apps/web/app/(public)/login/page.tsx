"use client";

import { Fingerprint } from "lucide-react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { GoogleIcon } from "@/components/icons/google-icon";
import { OAuthButton } from "@/components/oauth-button";
import { StatusBox } from "@/components/status-box";
import { authClient } from "@/lib/auth";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { passkeyMessageKey, usePasskeySupport } from "@/lib/passkeys";
import { trackWebEvent } from "@/lib/posthog";
import { getSafeReturnPath } from "@/lib/url";

type LoginMethod = "google" | "github" | "passkey";

export default function LoginPage() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const returnUrl = searchParams.get("returnUrl");
  const [pending, setPending] = useState<LoginMethod | null>(null);
  const passkeysSupported = usePasskeySupport();
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [lastMethod, setLastMethod] = useState<string | null>(null);

  useEffect(() => {
    setLastMethod(authClient.getLastUsedLoginMethod());
  }, []);

  const callbackURL = getSafeReturnPath(returnUrl) ?? "/dashboard";

  const signIn = async (provider: LoginMethod) => {
    if (pending) return;
    setPending(provider);
    setErrorKey(null);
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
      setErrorKey(
        provider === "passkey" ? passkeyMessageKey(err, "sign-in") : "account.login.failed",
      );
      setPending(null);
    }
  };

  return (
    <div className="space-y-3">
      <OAuthButton
        provider="google"
        icon={<GoogleIcon />}
        onClick={() => void signIn("google")}
        disabled={pending !== null}
        busy={pending === "google"}
        lastUsed={lastMethod === "google"}
      >
        {t("account.login.google")}
      </OAuthButton>

      <OAuthButton
        provider="github"
        icon={
          <Image
            src="/github-logo-dark.svg"
            alt=""
            width={20}
            height={20}
            className="dark:invert"
          />
        }
        onClick={() => void signIn("github")}
        disabled={pending !== null}
        busy={pending === "github"}
        lastUsed={lastMethod === "github"}
      >
        {t("account.login.github")}
      </OAuthButton>
      {passkeysSupported && (
        <OAuthButton
          provider="passkey"
          icon={<Fingerprint className="size-5" aria-hidden="true" />}
          onClick={() => void signIn("passkey")}
          disabled={pending !== null}
          busy={pending === "passkey"}
          lastUsed={lastMethod === "passkey"}
        >
          {t("account.login.passkey")}
        </OAuthButton>
      )}
      {passkeysSupported === false && lastMethod === "passkey" && (
        <StatusBox>{t("account.login.passkeysUnavailable")}</StatusBox>
      )}
      {errorKey && <StatusBox variant="error">{t(errorKey)}</StatusBox>}
    </div>
  );
}
