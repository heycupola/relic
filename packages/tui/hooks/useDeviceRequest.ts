import { hostname } from "node:os";
import {
  AuthenticationError,
  AuthNetworkError,
  DeviceLinkError,
  type DeviceUnlockRequest,
  extractErrorMessage,
  isConvexError,
  rememberPrivateKey,
  requestDeviceUnlock,
  waitForDeviceUnlock,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { useCallback, useEffect, useRef, useState } from "react";
import { getProtectedApi } from "../api";
import { deviceApprovalUrl } from "../utils/constants";
import { openUrl } from "../utils/ui";

const logger = createLogger("tui");

export type DeviceRequestStatus =
  | "asking"
  | "waiting"
  | "approved"
  | "denied"
  | "expired"
  | "failed";

/** The network can be away for a moment. An answer of the server, or no session, is final. */
function isTemporary(err: unknown): boolean {
  if (err instanceof AuthNetworkError) return true;
  return !isConvexError(err) && !(err instanceof AuthenticationError);
}

function statusOf(err: unknown): DeviceRequestStatus {
  if (!(err instanceof DeviceLinkError)) return "failed";
  if (err.code === "device_request_denied") return "denied";
  return err.code === "device_request_expired" ? "expired" : "failed";
}

/**
 * Asks the other devices of the account for the private key and waits for the answer. The
 * request starts with the first render and is deleted when the component goes.
 */
export function useDeviceRequest({
  onUnlocked,
}: {
  /** The private key is on this device now. `saved` is false when only this process has it. */
  onUnlocked: (saved: boolean) => void;
}) {
  const [status, setStatus] = useState<DeviceRequestStatus>("asking");
  const [reason, setReason] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;

  const start = useCallback(async () => {
    stop.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    stop.current = controller;
    setStatus("asking");
    setReason(null);
    setCode(null);
    const backend = getProtectedApi().deviceLink;
    try {
      const request: DeviceUnlockRequest = await requestDeviceUnlock(backend, hostname());
      if (!signal.aborted) {
        setCode(request.code);
        setStatus("waiting");
        trackEvent("tui_device_request_started");
        void openUrl(deviceApprovalUrl(request.code));
      }
      // A stopped request is deleted in here too.
      const privateKey = await waitForDeviceUnlock(backend, request, { signal, isTemporary });
      if (signal.aborted) return;
      setStatus("approved");
      const saved = await rememberPrivateKey(request.account, privateKey);
      trackEvent("tui_device_request_approved");
      onUnlockedRef.current(saved);
    } catch (err) {
      if (signal.aborted) return;
      const next = statusOf(err);
      if (next === "failed") logger.error("Could not unlock with another device:", err);
      setCode(null);
      setReason(next === "failed" ? extractErrorMessage(err) : null);
      setStatus(next);
    }
  }, []);

  useEffect(() => {
    void start();
    return () => stop.current?.abort();
  }, [start]);

  return { status, reason, code, url: code && deviceApprovalUrl(code), start };
}
