import { useRenderer } from "@opentui/react";
import { confirmPresence, NOT_CONFIRMED_MESSAGE } from "@repo/auth";
import { useCallback } from "react";

/**
 * Leaves the screen to the system while it asks for the login password. Throws when the password
 * isn't confirmed. Call it before the key of this device becomes a recovery code, a new master
 * password or the key of another device.
 */
export function usePresence(): () => void {
  const renderer = useRenderer();
  return useCallback(() => {
    renderer.suspend();
    try {
      if (confirmPresence() === "refused") throw new Error(NOT_CONFIRMED_MESSAGE);
    } finally {
      renderer.resume();
    }
  }, [renderer]);
}
