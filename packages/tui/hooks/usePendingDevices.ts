import type { PendingDevice } from "@repo/auth";
import { api } from "@repo/backend";
import { useQueries } from "convex/react";

const QUERIES = { pending: { query: api.deviceLink.listPending, args: {} } };
const NONE: PendingDevice[] = [];

/** The devices that wait for the private key, live. The newest one comes first. */
export function usePendingDevices(): PendingDevice[] {
  // `useQueries` returns an error where `useQuery` throws, and this one must not take a page down.
  const { pending } = useQueries(QUERIES);
  return Array.isArray(pending) ? pending : NONE;
}
