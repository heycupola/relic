import {
  generateRecoveryCode,
  normalizeRecoveryCode,
  UnlockError,
  unwrapWithPasskey,
  unwrapWithRecoveryCode,
  type WrappedPrivateKey,
  wrapWithRecoveryCode,
} from "@repo/crypto/unlock";
import type { MessageKey } from "@/lib/i18n";
import type { PasskeyPrfResult } from "@/lib/passkey-unlock";
import {
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  exportPublicKey,
  generateRSAKeyPair,
  generateSalt,
  VaultCryptoError,
} from "@/lib/vault-crypto";
import type { VaultUserKeys } from "@/lib/vault-types";

/** One entry of `api.unlockMethod.list`. */
export interface AccountCopy extends WrappedPrivateKey {
  id: string;
  kind: "recovery_code" | "passkey";
  credentialId?: string;
  createdAt: number;
}

export type PasskeyCopy = AccountCopy & { credentialId: string };

export interface AccountCopies {
  recoveryCode: AccountCopy | null;
  passkeys: PasskeyCopy[];
}

/** The private key of the account, open. Keep it in memory, and only for as long as needed. */
export interface OpenedKey {
  /** Extractable: every way in stores its own encrypted copy of it. */
  privateKey: CryptoKey;
  openedWith: "password" | "recovery_code" | "passkey";
}

/** Why the key did not open, as a text for the person. */
export class OpenError extends Error {
  constructor(readonly messageKey: MessageKey) {
    super(messageKey);
    this.name = "OpenError";
  }
}

export function openErrorKey(error: unknown): MessageKey {
  return error instanceof OpenError ? error.messageKey : "vault.errorUnlock";
}

/** What opens the current keys. A copy of older keys counts as none. */
export function currentCopies(rows: AccountCopy[], publicKey: string | undefined): AccountCopies {
  const current = rows.filter((row) => row.publicKey === publicKey);
  return {
    recoveryCode: current.find((row) => row.kind === "recovery_code") ?? null,
    passkeys: current.filter(
      (row): row is PasskeyCopy => row.kind === "passkey" && !!row.credentialId,
    ),
  };
}

/**
 * Whether the person never chose a master password: the recovery code stands in for it, so that
 * clients that only know a password still work. Such an account uses one salt for both copies.
 * As soon as either is made again, the salts differ.
 */
export function passwordIsRecoveryCode(
  userKeys: Pick<VaultUserKeys, "salt"> | null,
  copies: Pick<AccountCopies, "recoveryCode">,
): boolean {
  return !!userKeys && copies.recoveryCode?.salt === userKeys.salt;
}

async function tryPassword(keys: VaultUserKeys, password: string): Promise<CryptoKey | null> {
  try {
    return await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, password, keys.salt, true);
  } catch (error) {
    if (error instanceof VaultCryptoError && error.code === "DECRYPTION_FAILED") return null;
    throw error;
  }
}

/** Opens the key with the recovery code as the person typed it. The code is not used up. */
export async function openWithRecoveryCode(
  keys: VaultUserKeys,
  copies: Pick<AccountCopies, "recoveryCode">,
  input: string,
): Promise<OpenedKey> {
  let code: string;
  try {
    code = await normalizeRecoveryCode(input);
  } catch {
    throw new OpenError("recovery.errorCodeInvalid");
  }
  if (copies.recoveryCode) {
    try {
      const privateKey = await unwrapWithRecoveryCode(copies.recoveryCode, keys.publicKey, code);
      return { privateKey, openedWith: "recovery_code" };
    } catch (error) {
      if (!(error instanceof UnlockError)) throw error;
    }
  }
  // A setup without a master password that stopped halfway has the code only as the password.
  const privateKey = await tryPassword(keys, code);
  if (!privateKey) throw new OpenError("recovery.errorCodeWrong");
  return { privateKey, openedWith: "recovery_code" };
}

/** Opens the key with the master password. A recovery code typed into the same field works too. */
export async function openWithPassword(
  keys: VaultUserKeys,
  copies: Pick<AccountCopies, "recoveryCode">,
  input: string,
): Promise<OpenedKey> {
  const privateKey = await tryPassword(keys, input);
  if (privateKey) return { privateKey, openedWith: "password" };
  const isCode = await normalizeRecoveryCode(input).then(
    () => true,
    () => false,
  );
  if (isCode) return await openWithRecoveryCode(keys, copies, input);
  throw new OpenError("vault.errorPassword");
}

/** The text for a passkey prompt that gave no output. */
export function passkeyErrorKey(result: Exclude<PasskeyPrfResult, { status: "ok" }>): MessageKey {
  if (result.status === "cancelled") return "account.passkey.cancelled";
  if (result.status === "unsupported") return "recovery.errorPasskeyUnsupported";
  return result.error ?? "recovery.errorPasskeyFailed";
}

/** `result` comes from `getPasskeyPrf(copies.passkeys)`. */
export async function openWithPasskey(
  keys: VaultUserKeys,
  copies: Pick<AccountCopies, "passkeys">,
  result: PasskeyPrfResult,
): Promise<OpenedKey> {
  if (result.status !== "ok") throw new OpenError(passkeyErrorKey(result));
  const copy = copies.passkeys.find((row) => row.credentialId === result.credentialId);
  if (!copy) throw new OpenError("recovery.errorPasskeyWrong");
  try {
    const privateKey = await unwrapWithPasskey(copy, keys.publicKey, result.prfOutput);
    return { privateKey, openedWith: "passkey" };
  } catch (error) {
    if (error instanceof UnlockError) throw new OpenError("recovery.errorPasskeyWrong");
    throw error;
  }
}

export interface PreparedRecoveryCode {
  /** Show it once. Never store or send it. */
  code: string;
  copy: WrappedPrivateKey;
}

/** Makes a code in this page. It works, and an older one stops, once its copy is saved. */
export async function prepareRecoveryCode(
  privateKey: CryptoKey,
  publicKey: string,
): Promise<PreparedRecoveryCode> {
  const code = await generateRecoveryCode();
  return { code, copy: await wrapWithRecoveryCode(privateKey, publicKey, code) };
}

/** The arguments of `userKey.updatePassword`. */
export async function encryptWithNewPassword(
  privateKey: CryptoKey,
  password: string,
  salt = generateSalt(),
): Promise<{ newEncryptedPrivateKey: string; newSalt: string }> {
  return {
    newEncryptedPrivateKey: await encryptPrivateKeyWithPassword(privateKey, password, salt),
    newSalt: salt,
  };
}

export interface NewAccountKeys {
  keys: VaultUserKeys;
  privateKey: CryptoKey;
}

/** First keys behind a master password. Nothing is saved yet. */
export async function createKeysWithPassword(password: string): Promise<NewAccountKeys> {
  const pair = await generateRSAKeyPair();
  const salt = generateSalt();
  return {
    privateKey: pair.privateKey,
    keys: {
      publicKey: await exportPublicKey(pair.publicKey),
      encryptedPrivateKey: await encryptPrivateKeyWithPassword(pair.privateKey, password, salt),
      salt,
    },
  };
}

/** First keys without a master password: the recovery code is one. Nothing is saved yet. */
export async function createKeysWithRecoveryCode(): Promise<
  NewAccountKeys & { recovery: PreparedRecoveryCode }
> {
  const pair = await generateRSAKeyPair();
  const publicKey = await exportPublicKey(pair.publicKey);
  const recovery = await prepareRecoveryCode(pair.privateKey, publicKey);
  const { salt } = recovery.copy;
  return {
    privateKey: pair.privateKey,
    recovery,
    keys: {
      publicKey,
      encryptedPrivateKey: await encryptPrivateKeyWithPassword(
        pair.privateKey,
        recovery.code,
        salt,
      ),
      salt,
    },
  };
}
