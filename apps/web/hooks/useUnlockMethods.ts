"use client";

import { api } from "@repo/backend";
import { wrapWithPasskey } from "@repo/crypto/unlock";
import { useMutation, useQuery } from "convex/react";
import { useMemo } from "react";
import { authClient } from "@/lib/auth";
import type { PasskeyCredentialHint, PasskeyPrfResult } from "@/lib/passkey-unlock";
import {
  type AccountCopies,
  currentCopies,
  encryptWithNewPassword,
  type OpenedKey,
  passwordIsRecoveryCode,
  type PreparedRecoveryCode,
} from "@/lib/recovery";
import type { VaultUserKeys } from "@/lib/vault-types";

export interface UnlockMethods extends AccountCopies {
  /** Until this is false, everything else is empty. */
  loading: boolean;
  /** The person has no master password: their recovery code stands in for it. */
  passwordIsCode: boolean;
  /** Every passkey that signs in, whether or not it opens the keys. Null while it loads. */
  signInPasskeys: PasskeyCredentialHint[] | null;
  /** Saves a code that the person has confirmed. An older one stops working. Safe to repeat. */
  saveRecoveryCode: (opened: OpenedKey, prepared: PreparedRecoveryCode) => Promise<void>;
  /** Lets a passkey open the keys. Safe to repeat. */
  savePasskey: (
    privateKey: CryptoKey,
    passkey: Extract<PasskeyPrfResult, { status: "ok" }>,
    publicKey?: string,
  ) => Promise<void>;
  /** Sets a new master password without the old one. Codes and passkeys keep working. */
  resetPassword: (opened: OpenedKey, newPassword: string) => Promise<void>;
}

function resetSource(opened: OpenedKey) {
  return opened.openedWith === "passkey" ? "passkey" : "recovery_code";
}

/** `account` is undefined while it loads. */
export function useUnlockMethods(
  account: { id: string; keys: VaultUserKeys | null } | undefined,
): UnlockMethods {
  const rows = useQuery(api.unlockMethod.list, account ? {} : "skip");
  const { data: listed, isPending } = authClient.useListPasskeys();
  const saveCode = useMutation(api.unlockMethod.saveRecoveryCode);
  const savePasskeyCopy = useMutation(api.unlockMethod.savePasskey);
  const updatePassword = useMutation(api.userKey.updatePassword);

  const userId = account?.id;
  const keys = account?.keys ?? null;
  const publicKey = keys?.publicKey;
  const copies = useMemo(() => currentCopies(rows ?? [], publicKey), [rows, publicKey]);
  const passwordIsCode = passwordIsRecoveryCode(keys, copies);
  const signInPasskeys = useMemo(
    () =>
      isPending || !userId
        ? null
        : (listed ?? [])
            .filter((key) => key.userId === userId)
            .map((key) => ({ credentialId: key.credentialID, transports: key.transports })),
    [listed, isPending, userId],
  );

  return {
    ...copies,
    loading: rows === undefined,
    passwordIsCode,
    signInPasskeys,
    saveRecoveryCode: async (opened, { code, copy }) => {
      // A retry after the answer got lost, or after a later step failed.
      if (copies.recoveryCode?.wrappedPrivateKey === copy.wrappedPrivateKey) return;
      // The old code would go on to work as the password. Replace that first: if the second step
      // fails, repeating it is enough.
      if (passwordIsCode) {
        await updatePassword({
          ...(await encryptWithNewPassword(opened.privateKey, code, copy.salt)),
          resetWith: resetSource(opened),
          publicKey,
        });
      }
      await saveCode(copy);
    },
    savePasskey: async (privateKey, { credentialId, prfOutput }, newPublicKey) => {
      const owner = newPublicKey ?? publicKey;
      if (!owner) throw new Error("The account has no encryption keys");
      await savePasskeyCopy({
        ...(await wrapWithPasskey(privateKey, owner, prfOutput)),
        credentialId,
      });
    },
    resetPassword: async (opened, newPassword) => {
      await updatePassword({
        ...(await encryptWithNewPassword(opened.privateKey, newPassword)),
        resetWith: opened.openedWith === "password" ? undefined : opened.openedWith,
        publicKey,
      });
    },
  };
}
