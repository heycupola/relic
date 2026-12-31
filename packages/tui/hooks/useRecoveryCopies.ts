import { loadRecoveryCopies, type RecoveryCopies } from "@repo/auth";
import { api } from "@repo/backend";
import { useQueries } from "convex/react";
import { useEffect, useState } from "react";

const QUERIES = { copies: { query: api.unlockMethod.list, args: {} } };

/**
 * What opens the account besides its master password, live. Null while it is loading, and
 * `failed` when it can't be loaded.
 */
export function useRecoveryCopies(publicKey: string | null | undefined): {
  copies: RecoveryCopies | null;
  failed: boolean;
} {
  // `useQueries` returns an error where `useQuery` throws, and this one must not take a page down.
  const { copies: rows } = useQueries(QUERIES);
  const [copies, setCopies] = useState<RecoveryCopies | null>(null);

  useEffect(() => {
    if (!publicKey || !Array.isArray(rows)) return;
    let cancelled = false;
    void loadRecoveryCopies({ listCopies: async () => rows }, publicKey).then((next) => {
      if (!cancelled) setCopies(next);
    });
    return () => {
      cancelled = true;
    };
  }, [rows, publicKey]);

  return { copies, failed: rows instanceof Error };
}
