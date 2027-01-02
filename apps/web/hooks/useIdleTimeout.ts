import { useEffect, useRef } from "react";

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
];

/** Calls `onIdle` after a period without pointer, key, wheel or touch activity while `active`. */
export function useIdleTimeout(active: boolean, timeoutMs: number, onIdle: () => void) {
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!active) return;

    let lastActivity = Date.now();
    const markActive = () => {
      lastActivity = Date.now();
    };
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, markActive, { passive: true });
    }

    const checkIdle = () => {
      if (Date.now() - lastActivity >= timeoutMs) onIdleRef.current();
    };
    const interval = window.setInterval(
      checkIdle,
      Math.min(15_000, Math.max(1_000, Math.floor(timeoutMs / 4))),
    );
    // A timer sleeps with the tab, so look again when the person comes back.
    const handleVisibility = () => {
      if (document.visibilityState === "visible") checkIdle();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      for (const eventName of ACTIVITY_EVENTS) window.removeEventListener(eventName, markActive);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [active, timeoutMs]);
}
