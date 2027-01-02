"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIdleTimeout } from "@/hooks/useIdleTimeout";
import type { MessageKey } from "@/lib/i18n";
import { type OpenedKey, openErrorKey } from "@/lib/recovery";
import { unwrapAESKeyWithRSA, VaultCryptoError } from "@/lib/vault-crypto";
import type { VaultUserKeys } from "@/lib/vault-types";

/** Five minutes without pointer, key, wheel, or touch activity locks the vault. */
export const VAULT_IDLE_TIMEOUT_MS = 5 * 60_000;

export type VaultLockReason = "manual" | "idle" | "key_changed" | "left";

export type VaultUnlockResult = { ok: true; opened: OpenedKey } | { ok: false; error: MessageKey };

interface UseVaultSessionOptions {
  encryptedProjectKey: string | undefined;
  keyVersion: number | undefined;
  userKeys: VaultUserKeys | null;
  idleTimeoutMs?: number;
}

export interface VaultSession {
  unlocked: boolean;
  unlocking: boolean;
  projectKey: CryptoKey | null;
  unlockedKeyVersion: number | null;
  lockReason: VaultLockReason | null;
  /** `open` gets the private key by password, recovery code or passkey. */
  unlock: (open: () => Promise<OpenedKey>) => Promise<VaultUnlockResult>;
  /**
   * The private key of the account, for a new password, code or passkey copy. Null once the
   * vault locks or `forgetAccountKey` was called.
   */
  accountKey: () => OpenedKey | null;
  forgetAccountKey: () => void;
  lock: (reason?: VaultLockReason) => void;
}

/**
 * Holds the unwrapped project key in memory for one project page, and the private key of the
 * account for as long as the page offers something that needs it.
 * Nothing is written to storage; closing the tab, unmounting the page, idling, or
 * rotating the project key drops the only reference.
 */
export function useVaultSession({
  encryptedProjectKey,
  keyVersion,
  userKeys,
  idleTimeoutMs = VAULT_IDLE_TIMEOUT_MS,
}: UseVaultSessionOptions): VaultSession {
  const keyRef = useRef<{ key: CryptoKey; keyVersion: number } | null>(null);
  const accountKeyRef = useRef<OpenedKey | null>(null);
  const unlockingRef = useRef(false);
  const mountedRef = useRef(true);

  const [unlocked, setUnlocked] = useState(false);
  const [unlockedKeyVersion, setUnlockedKeyVersion] = useState<number | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [lockReason, setLockReason] = useState<VaultLockReason | null>(null);

  const lock = useCallback((reason: VaultLockReason = "manual") => {
    keyRef.current = null;
    accountKeyRef.current = null;
    setUnlocked(false);
    setUnlockedKeyVersion(null);
    setLockReason(reason);
  }, []);

  // Drop the key as soon as the page is hidden or closed, and when this page unmounts.
  useEffect(() => {
    mountedRef.current = true;
    const clear = () => {
      keyRef.current = null;
      accountKeyRef.current = null;
    };
    window.addEventListener("pagehide", clear);
    window.addEventListener("beforeunload", clear);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("beforeunload", clear);
      clear();
    };
  }, []);

  useIdleTimeout(unlocked, idleTimeoutMs, () => lock("idle"));

  // A rotated project key (or a lost session's user keys) invalidates what we hold.
  useEffect(() => {
    if (!unlocked) return;
    if (!userKeys) {
      lock("manual");
      return;
    }
    if (
      keyVersion !== undefined &&
      unlockedKeyVersion !== null &&
      keyVersion !== unlockedKeyVersion
    ) {
      lock("key_changed");
    }
  }, [unlocked, userKeys, keyVersion, unlockedKeyVersion, lock]);

  const unlock = useCallback(
    async (open: () => Promise<OpenedKey>): Promise<VaultUnlockResult> => {
      if (unlockingRef.current) {
        return { ok: false, error: "vault.unlocking" };
      }
      if (!encryptedProjectKey || keyVersion === undefined) {
        return { ok: false, error: "vault.errorNotReady" };
      }

      unlockingRef.current = true;
      setUnlocking(true);

      try {
        const opened = await open();
        const projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, opened.privateKey);

        // The user may have navigated away while Argon2id was running.
        if (!mountedRef.current) {
          return { ok: false, error: "vault.errorUnlock" };
        }

        keyRef.current = { key: projectKey, keyVersion };
        accountKeyRef.current = opened;
        setUnlocked(true);
        setUnlockedKeyVersion(keyVersion);
        setLockReason(null);
        return { ok: true, opened };
      } catch (error) {
        if (error instanceof VaultCryptoError && error.code === "KEY_UNWRAP_FAILED") {
          return { ok: false, error: "vault.errorKey" };
        }
        return { ok: false, error: openErrorKey(error) };
      } finally {
        unlockingRef.current = false;
        setUnlocking(false);
      }
    },
    [encryptedProjectKey, keyVersion],
  );

  const accountKey = useCallback(() => accountKeyRef.current, []);
  const forgetAccountKey = useCallback(() => {
    accountKeyRef.current = null;
  }, []);

  return {
    unlocked,
    unlocking,
    projectKey: unlocked ? (keyRef.current?.key ?? null) : null,
    unlockedKeyVersion,
    lockReason,
    unlock,
    accountKey,
    forgetAccountKey,
    lock,
  };
}
