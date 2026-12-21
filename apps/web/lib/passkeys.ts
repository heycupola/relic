import { useEffect, useState } from "react";
import type { Translate } from "@/lib/i18n";
import english from "./i18n/en/account.json";

// Don't check for a platform authenticator: phones and external security keys also work.
export function usePasskeySupport() {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    setSupported(
      window.isSecureContext &&
        typeof window.PublicKeyCredential !== "undefined" &&
        typeof navigator.credentials?.create === "function" &&
        typeof navigator.credentials?.get === "function",
    );
  }, []);
  return supported;
}

export const PASSKEY_NAME_LIMIT = 64;

export function validPasskeyName(name: string): boolean {
  return !!name.trim() && name.trim().length <= PASSKEY_NAME_LIMIT && !/[\p{Cc}\p{Cf}]/u.test(name);
}

type PasskeyAction = "sign-in" | "add" | "rename" | "remove" | "list";

/** Never forward WebAuthn responses or browser-specific exception messages into the page. */
export function passkeyMessageKey(error: unknown, action: PasskeyAction): keyof typeof english {
  const failure = error as { code?: unknown; status?: unknown; name?: unknown } | null;
  switch (failure?.code) {
    case "SESSION_NOT_FRESH":
    case "SESSION_REQUIRED":
      return "account.passkey.refreshSession";
    case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
    case "PREVIOUSLY_REGISTERED":
      return "account.passkey.alreadyRegistered";
    case "USER_VERIFICATION_REQUIRED":
      return "account.passkey.verifyIdentity";
    case "CHALLENGE_NOT_FOUND":
      return "account.passkey.expired";
    case "ERROR_INVALID_RP_ID":
    case "ERROR_INVALID_DOMAIN":
      return "account.passkey.unavailableDomain";
    case "AUTH_CANCELLED":
    case "REGISTRATION_CANCELLED":
    case "ERROR_CEREMONY_ABORTED":
    case "ERROR_PASSTHROUGH_SEE_CAUSE":
      return "account.passkey.cancelled";
  }
  if (failure?.name === "NotAllowedError" || failure?.name === "AbortError") {
    return "account.passkey.cancelled";
  }
  if (action === "sign-in") return "account.passkey.signInFailed";
  if (failure?.status === 401) return "account.passkey.signInRequired";
  switch (action) {
    case "list":
      return "account.passkey.listFailed";
    case "add":
      return "account.passkey.addFailed";
    case "rename":
      return "account.passkey.renameFailed";
    case "remove":
      return "account.passkey.removeFailed";
  }
}

export function passkeyMessage(error: unknown, action: PasskeyAction, t?: Translate): string {
  const key = passkeyMessageKey(error, action);
  return t ? t(key) : english[key];
}
