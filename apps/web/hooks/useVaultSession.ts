"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  decryptPrivateKeyWithPassword,
  unwrapAESKeyWithRSA,
  VaultCryptoError,
} from "@/lib/vault-crypto";
import type { MessageKey } from "@/lib/i18n";
import type { VaultUserKeys } from "@/lib/vault-types";

/** Five minutes without pointer, key, wheel, or touch activity locks the vault. */
export const VAULT_IDLE_TIMEOUT_MS = 5 * 60_000;

export type VaultLockReason = "manual" | "idle" | "key_changed" | "left";

export interface VaultUnlockResult {
  ok: boolean;
  error?: MessageKey;
}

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
  unlock: (password: string, keysOverride?: VaultUserKeys) => Promise<VaultUnlockResult>;
  lock: (reason?: VaultLockReason) => void;
}

/**
 * Holds the unwrapped project key in memory for one project page.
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
  const unlockingRef = useRef(false);
  const mountedRef = useRef(true);
  const lastActivityRef = useRef(0);

  const [unlocked, setUnlocked] = useState(false);
  const [unlockedKeyVersion, setUnlockedKeyVersion] = useState<number | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [lockReason, setLockReason] = useState<VaultLockReason | null>(null);

  const lock = useCallback((reason: VaultLockReason = "manual") => {
    keyRef.current = null;
    setUnlocked(false);
    setUnlockedKeyVersion(null);
    setLockReason(reason);
  }, []);

  // Drop the key as soon as the page is hidden or closed, and when this page unmounts.
  useEffect(() => {
    mountedRef.current = true;
    const clear = () => {
      keyRef.current = null;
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

  // Lock after a period without user activity while the vault is open.
  useEffect(() => {
    if (!unlocked) return;

    lastActivityRef.current = Date.now();
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const activityEvents: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "wheel",
      "touchstart",
    ];
    for (const eventName of activityEvents) {
      window.addEventListener(eventName, markActive, { passive: true });
    }

    const checkIdle = () => {
      if (Date.now() - lastActivityRef.current >= idleTimeoutMs) {
        lock("idle");
      }
    };
    const interval = window.setInterval(
      checkIdle,
      Math.min(15_000, Math.max(1_000, Math.floor(idleTimeoutMs / 4))),
    );
    const handleVisibility = () => {
      if (document.visibilityState === "visible") checkIdle();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      for (const eventName of activityEvents) {
        window.removeEventListener(eventName, markActive);
      }
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [unlocked, idleTimeoutMs, lock]);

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
    async (password: string, keysOverride?: VaultUserKeys): Promise<VaultUnlockResult> => {
      if (unlockingRef.current) {
        return { ok: false, error: "vault.unlocking" };
      }

      const keys = keysOverride ?? userKeys;
      if (!encryptedProjectKey || keyVersion === undefined || !keys) {
        return { ok: false, error: "vault.errorNotReady" };
      }

      unlockingRef.current = true;
      setUnlocking(true);

      try {
        const privateKey = await decryptPrivateKeyWithPassword(
          keys.encryptedPrivateKey,
          password,
          keys.salt,
        );
        const projectKey = await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey);

        // The user may have navigated away while Argon2id was running.
        if (!mountedRef.current) {
          return { ok: false, error: "vault.errorUnlock" };
        }

        keyRef.current = { key: projectKey, keyVersion };
        lastActivityRef.current = Date.now();
        setUnlocked(true);
        setUnlockedKeyVersion(keyVersion);
        setLockReason(null);
        return { ok: true };
      } catch (error) {
        if (error instanceof VaultCryptoError && error.code === "DECRYPTION_FAILED") {
          return { ok: false, error: "vault.errorPassword" };
        }
        if (error instanceof VaultCryptoError && error.code === "KEY_UNWRAP_FAILED") {
          return { ok: false, error: "vault.errorKey" };
        }
        return { ok: false, error: "vault.errorUnlock" };
      } finally {
        unlockingRef.current = false;
        setUnlocking(false);
      }
    },
    [encryptedProjectKey, keyVersion, userKeys],
  );

  return {
    unlocked,
    unlocking,
    projectKey: unlocked ? (keyRef.current?.key ?? null) : null,
    unlockedKeyVersion,
    lockReason,
    unlock,
    lock,
  };
}
