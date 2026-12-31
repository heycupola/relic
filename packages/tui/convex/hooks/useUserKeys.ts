import { type AccountKeys, cacheUserKeys, clearPrivateKey, getUserKeyCacheDb } from "@repo/auth";
import { createLogger, trackError } from "@repo/logger";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getProtectedApi } from "../../api";

const logger = createLogger("tui");

interface UseUserKeysOptions {
  onError?: (error: Error) => void;
}

interface UseUserKeysReturn {
  publicKey: string | null;
  encryptedPrivateKey: string | null;
  salt: string | null;
  /** What opens the private key, once it is loaded. */
  accountKeys: AccountKeys | null;
  hasKeys: boolean;
  isLoading: boolean;
  isStoring: boolean;
  isRotating: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
  storeUserKeys: (args: {
    publicKey: string;
    encryptedPrivateKey: string;
    salt: string;
  }) => Promise<void>;
  rotateUserKeys: (args: {
    newPublicKey: string;
    newEncryptedPrivateKey: string;
    newSalt: string;
    rewrappedShares?: Array<{ shareId: string; newEncryptedProjectKey: string }>;
    rewrappedOwnedProjects?: Array<{ projectId: string; newEncryptedProjectKey: string }>;
  }) => Promise<void>;
  checkHasKeys: () => Promise<boolean>;
  clearError: () => void;
}

export function useUserKeys(options?: UseUserKeysOptions): UseUserKeysReturn {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [encryptedPrivateKey, setEncryptedPrivateKey] = useState<string | null>(null);
  const [salt, setSalt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isStoring, setIsStoring] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const onErrorRef = useRef<((error: Error) => void) | undefined>(options?.onError);
  useEffect(() => {
    onErrorRef.current = options?.onError;
  }, [options?.onError]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const fetchUserKeys = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const api = getProtectedApi();
      await api.ensureAuth();
      const user = await api.getCurrentUser();
      setPublicKey(user.publicKey ?? null);
      setEncryptedPrivateKey(user.encryptedPrivateKey ?? null);
      setSalt(user.salt ?? null);

      // NOTE: Update local key cache for CLI usage
      if (user.encryptedPrivateKey && user.salt) {
        const userKeyDb = await getUserKeyCacheDb();
        cacheUserKeys(userKeyDb, {
          encryptedPrivateKey: user.encryptedPrivateKey,
          salt: user.salt,
          publicKey: user.publicKey,
          keysUpdatedAt: user.keysUpdatedAt ?? Date.now(),
        });
      }
    } catch (err) {
      logger.error("Failed to fetch user keys:", err);
      trackError("tui", err, { action: "fetch_user_keys" });
      const error = err instanceof Error ? err : new Error("Failed to fetch user keys");
      setError(error);
      onErrorRef.current?.(error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const checkHasKeys = useCallback(async (): Promise<boolean> => {
    try {
      const api = getProtectedApi();
      await api.ensureAuth();
      return await api.hasUserKeys();
    } catch (err) {
      logger.error("Failed to check if user has keys:", err);
      const error = err instanceof Error ? err : new Error("Failed to check if user has keys");
      setError(error);
      onErrorRef.current?.(error);
      return false;
    }
  }, []);

  const storeUserKeys = useCallback(
    async (args: { publicKey: string; encryptedPrivateKey: string; salt: string }) => {
      setIsStoring(true);
      setError(null);

      try {
        const api = getProtectedApi();
        await api.ensureAuth();
        await api.storeUserKeys(args);
        setPublicKey(args.publicKey);
        setEncryptedPrivateKey(args.encryptedPrivateKey);
        setSalt(args.salt);

        const userKeyDb = await getUserKeyCacheDb();
        cacheUserKeys(userKeyDb, {
          encryptedPrivateKey: args.encryptedPrivateKey,
          salt: args.salt,
          publicKey: args.publicKey,
          keysUpdatedAt: Date.now(),
        });
      } catch (err) {
        logger.error("Failed to store user keys:", err);
        trackError("tui", err, { action: "store_user_keys" });
        const error = err instanceof Error ? err : new Error("Failed to store user keys");
        setError(error);
        onErrorRef.current?.(error);
        throw error;
      } finally {
        setIsStoring(false);
      }
    },
    [],
  );

  const rotateUserKeys = useCallback(
    async (args: {
      newPublicKey: string;
      newEncryptedPrivateKey: string;
      newSalt: string;
      rewrappedShares?: Array<{ shareId: string; newEncryptedProjectKey: string }>;
      rewrappedOwnedProjects?: Array<{ projectId: string; newEncryptedProjectKey: string }>;
    }) => {
      setIsRotating(true);
      setError(null);

      try {
        const api = getProtectedApi();
        await api.ensureAuth();
        await api.rotateUserKeys({
          newPublicKey: args.newPublicKey,
          newEncryptedPrivateKey: args.newEncryptedPrivateKey,
          newSalt: args.newSalt,
          rewrappedShares: args.rewrappedShares ?? [],
          rewrappedOwnedProjects: args.rewrappedOwnedProjects ?? [],
        });
        setPublicKey(args.newPublicKey);
        setEncryptedPrivateKey(args.newEncryptedPrivateKey);
        setSalt(args.newSalt);
        // A private key that this device saved is the one that was just replaced.
        await clearPrivateKey();

        const userKeyDb = await getUserKeyCacheDb();
        cacheUserKeys(userKeyDb, {
          encryptedPrivateKey: args.newEncryptedPrivateKey,
          salt: args.newSalt,
          publicKey: args.newPublicKey,
          keysUpdatedAt: Date.now(),
        });
      } catch (err) {
        logger.error("Failed to rotate user keys:", err);
        const error = err instanceof Error ? err : new Error("Failed to rotate user keys");
        setError(error);
        onErrorRef.current?.(error);
        throw error;
      } finally {
        setIsRotating(false);
      }
    },
    [],
  );

  useEffect(() => {
    fetchUserKeys();
  }, [fetchUserKeys]);

  const hasKeys = publicKey !== null && encryptedPrivateKey !== null && salt !== null;
  const accountKeys = useMemo<AccountKeys | null>(
    () => (encryptedPrivateKey && salt ? { encryptedPrivateKey, salt, publicKey } : null),
    [encryptedPrivateKey, salt, publicKey],
  );

  return {
    publicKey,
    encryptedPrivateKey,
    salt,
    accountKeys,
    hasKeys,
    isLoading,
    isStoring,
    isRotating,
    error,
    refetch: fetchUserKeys,
    storeUserKeys,
    rotateUserKeys,
    checkHasKeys,
    clearError,
  };
}
