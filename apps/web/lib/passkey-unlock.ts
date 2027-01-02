import { PASSKEY_PRF_INPUT } from "@repo/crypto/unlock";
import { authClient } from "@/lib/auth";
import type { MessageKey } from "@/lib/i18n";
import { passkeyMessageKey } from "@/lib/passkeys";

/**
 * Gets the WebAuthn PRF output of a sign-in passkey: 32 bytes that only the passkey can make,
 * and that open the private key of the account.
 *
 * The output and the signed response stay in this page. Nothing here sends them anywhere, so
 * this proves nothing to the server and must not be used to sign in.
 */

const PRF_OUTPUT_LENGTH = 32;
const TIMEOUT_MS = 2 * 60_000;

export type PasskeyPrfResult =
  | { status: "ok"; credentialId: string; prfOutput: Uint8Array<ArrayBuffer> }
  /** The browser or the place that keeps the passkey can't do this. The passkey still signs in. */
  | { status: "unsupported" }
  /** Closed, timed out, or no such passkey on this device. Browsers don't say which. */
  | { status: "cancelled" }
  | { status: "failed"; error?: MessageKey };

export interface PasskeyCredentialHint {
  /** Base64url, as Better Auth and `unlockMethod.credentialId` store it. */
  credentialId: string;
  transports?: string | null;
}

/**
 * Asks for the output when the passkey is made. A registration that only names the extension is
 * not enough: 1Password then turns it off, and some security keys never give an output for it.
 */
const createExtensions: AuthenticationExtensionsClientInputs = {
  prf: { eval: { first: PASSKEY_PRF_INPUT } },
};

type AddPasskeyOptions = NonNullable<Parameters<typeof authClient.passkey.addPasskey>[0]>;

/** What every `addPasskey` call of the website passes, so that the new passkey can unlock too. */
export const passkeyCreateOptions: Pick<AddPasskeyOptions, "extensions"> = {
  // Better Auth's types don't know this extension. It hands the object to the browser as it is.
  extensions: createExtensions as AddPasskeyOptions["extensions"],
};

export function canUsePasskeys(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.get === "function"
  );
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** The output, or null for anything that isn't one. */
export function readPrfOutput(extensionResults: unknown): Uint8Array<ArrayBuffer> | null {
  const first = (extensionResults as AuthenticationExtensionsClientOutputs | undefined)?.prf
    ?.results?.first;
  if (!first) return null;
  const bytes = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  return bytes.length === PRF_OUTPUT_LENGTH ? new Uint8Array(bytes) : null;
}

/**
 * Call it from a click: browsers refuse to ask without one. Without `credentials`, the person
 * picks any passkey they have for this site, so check afterwards that it is one of the account.
 */
export async function getPasskeyPrf(
  credentials: PasskeyCredentialHint[] = [],
  signal?: AbortSignal,
): Promise<PasskeyPrfResult> {
  if (!canUsePasskeys()) return { status: "unsupported" };
  try {
    const credential = (await navigator.credentials.get({
      signal,
      publicKey: {
        // Nobody checks the signature, so the challenge only has to be there.
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: window.location.hostname,
        userVerification: "required",
        timeout: TIMEOUT_MS,
        allowCredentials: credentials.map(({ credentialId, transports }) => ({
          type: "public-key",
          id: fromBase64Url(credentialId),
          transports: transports ? (transports.split(",") as AuthenticatorTransport[]) : undefined,
        })),
        // One input for every passkey. 1Password fails with `evalByCredential`.
        extensions: { prf: { eval: { first: PASSKEY_PRF_INPUT } } },
      },
    })) as PublicKeyCredential | null;
    if (!credential) return { status: "cancelled" };
    const prfOutput = readPrfOutput(credential.getClientExtensionResults());
    if (!prfOutput) return { status: "unsupported" };
    return { status: "ok", credentialId: credential.id, prfOutput };
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    if (name === "NotAllowedError" || name === "AbortError") return { status: "cancelled" };
    if (name === "NotSupportedError") return { status: "unsupported" };
    return { status: "failed" };
  }
}

export type NewPasskeyResult =
  | PasskeyPrfResult
  /** The passkey is saved, but the browser gives the output only to `getPasskeyPrf`. */
  | { status: "ask_again"; credentialId: string };

/** Adds a sign-in passkey to the account and gets its output, in one prompt where possible. */
export async function createPasskeyWithPrf(): Promise<NewPasskeyResult> {
  if (!canUsePasskeys()) return { status: "unsupported" };
  try {
    const result = await authClient.passkey.addPasskey({
      ...passkeyCreateOptions,
      returnWebAuthnResponse: true,
    });
    if (result.error || !("webauthn" in result) || !result.webauthn) {
      const error = passkeyMessageKey(result.error, "add");
      return error === "account.passkey.cancelled"
        ? { status: "cancelled" }
        : { status: "failed", error };
    }
    // Better Auth takes these results off the response before it sends it.
    const extensionResults = result.webauthn.clientExtensionResults;
    const credentialId = result.webauthn.response.id;
    const prfOutput = readPrfOutput(extensionResults);
    if (prfOutput) return { status: "ok", credentialId, prfOutput };
    const enabled = (extensionResults as AuthenticationExtensionsClientOutputs).prf?.enabled;
    return enabled === false ? { status: "unsupported" } : { status: "ask_again", credentialId };
  } catch (error) {
    const key = passkeyMessageKey(error, "add");
    return key === "account.passkey.cancelled"
      ? { status: "cancelled" }
      : { status: "failed", error: key };
  }
}
