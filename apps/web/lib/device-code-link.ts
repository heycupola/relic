/** `relic unlock --device` opens this page with its code after the `#`. */
export const UNLOCK_DEVICE_PATH = "/dashboard/unlock-device";

const HELD_CODE_KEY = "relic:device-code";
/** A request lives for ten minutes, so an older code is of no use. */
const MAX_AGE_MS = 10 * 60_000;

/** The code in a fragment such as `#7K2M-9XQ4-B3TN`, or null. Other text never gets on the page. */
export function readDeviceCode(hash: string): string | null {
  const code = hash.replace(/^#/, "");
  return /^[0-9a-z]{4}-?[0-9a-z]{4}-?[0-9a-z]{4}$/i.test(code) ? code.toUpperCase() : null;
}

/**
 * Keeps the code while the person signs in. The return address of the login goes to servers,
 * and the code must not, so it waits in this tab instead.
 */
export function holdDeviceCode(): void {
  const code = readDeviceCode(window.location.hash);
  if (!code) return;
  try {
    window.sessionStorage.setItem(HELD_CODE_KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {
    // Without storage the person types the code.
  }
}

/** The code from the address, or the one from before the login. Removes it from both. */
export function takeDeviceCode(): string | null {
  const { hash, pathname, search } = window.location;
  if (hash) window.history.replaceState({}, "", `${pathname}${search}`);
  let held: { code?: unknown; at?: unknown } | null = null;
  try {
    held = JSON.parse(window.sessionStorage.getItem(HELD_CODE_KEY) ?? "null");
    window.sessionStorage.removeItem(HELD_CODE_KEY);
  } catch {
    // Storage is blocked, or holds something else.
  }
  const fromAddress = readDeviceCode(hash);
  if (fromAddress) return fromAddress;
  if (typeof held?.at !== "number" || Date.now() - held.at > MAX_AGE_MS) return null;
  return typeof held.code === "string" ? readDeviceCode(held.code) : null;
}
