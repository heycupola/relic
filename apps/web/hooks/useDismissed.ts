import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// Storage can be unavailable (private mode, blocked cookies). Then it only stays hidden for this visit.
const dismissedNow = new Set<string>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function isDismissed(key: string) {
  if (dismissedNow.has(key)) return true;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/** Whether someone has hidden a part of the page for good. It counts as hidden until the page runs. */
export function useDismissed(key: string) {
  const dismissed = useSyncExternalStore(
    subscribe,
    () => isDismissed(key),
    () => true,
  );

  const dismiss = () => {
    dismissedNow.add(key);
    try {
      localStorage.setItem(key, "1");
    } catch {
      // `dismissedNow` already remembers it.
    }
    for (const notify of listeners) notify();
  };

  return [dismissed, dismiss] as const;
}
