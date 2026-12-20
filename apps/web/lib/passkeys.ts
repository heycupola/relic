import { useEffect, useState } from "react";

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

/** Never forward WebAuthn responses or browser-specific exception messages into the page. */
export function passkeyMessage(
  error: unknown,
  action: "sign-in" | "add" | "rename" | "remove" | "list",
): string {
  const failure = error as { code?: unknown; status?: unknown; name?: unknown } | null;
  switch (failure?.code) {
    case "SESSION_NOT_FRESH":
    case "SESSION_REQUIRED":
      return "For your security, sign out and sign back in before managing passkeys.";
    case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
    case "PREVIOUSLY_REGISTERED":
      return "This passkey is already registered. Try a different device or password manager.";
    case "USER_VERIFICATION_REQUIRED":
      return "Verify your identity on your device with a PIN, fingerprint or face scan, then try again.";
    case "CHALLENGE_NOT_FOUND":
      return "The passkey request expired. Please try again.";
    case "ERROR_INVALID_RP_ID":
    case "ERROR_INVALID_DOMAIN":
      return "Passkeys aren't available on this domain. Open Relic on its configured sign-in domain.";
    case "AUTH_CANCELLED":
    case "REGISTRATION_CANCELLED":
    case "ERROR_CEREMONY_ABORTED":
    case "ERROR_PASSTHROUGH_SEE_CAUSE":
      return "The passkey request was cancelled or timed out. Try again when you're ready.";
  }
  if (failure?.name === "NotAllowedError" || failure?.name === "AbortError") {
    return "The passkey request was cancelled or timed out. Try again when you're ready.";
  }
  if (action === "sign-in") {
    return "Couldn't sign in with a passkey. Try again or use Google or GitHub.";
  }
  if (failure?.status === 401) return "Sign in again to manage your passkeys.";
  if (action === "list") return "Couldn't load your passkeys.";
  return `Couldn't ${action} this passkey. Please try again.`;
}
