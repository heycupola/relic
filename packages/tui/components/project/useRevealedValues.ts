import { useEffect, useRef, useState } from "react";
import type { Secret } from "../../types/models";
import type { ValueDisplay } from "./rows";

interface UseRevealedValuesOptions {
  /** Values are asked for. Turning this off drops them. */
  show: boolean;
  /** The secrets of the list that has the focus. */
  secrets: Secret[];
  decryptSecrets: (secrets: Secret[]) => Promise<Map<string, string>>;
  /** Decrypting failed as a whole, for example because the project key is not there. */
  onFailed: (error: unknown) => void;
}

/**
 * The decrypted values of the secrets on the screen. Plaintext only exists here and only while
 * values are shown: hiding them, or leaving the list, drops it.
 */
export function useRevealedValues({
  show,
  secrets,
  decryptSecrets,
  onFailed,
}: UseRevealedValuesOptions) {
  const [revealed, setRevealed] = useState<{
    values: Map<string, string>;
    of: Secret[];
  } | null>(null);
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;

  useEffect(() => {
    if (!show) {
      setRevealed(null);
      return;
    }
    let cancelled = false;
    decryptSecrets(secrets)
      .then((values) => {
        if (!cancelled) setRevealed({ values, of: secrets });
      })
      .catch((error: unknown) => {
        if (!cancelled) onFailedRef.current(error);
      });
    return () => {
      cancelled = true;
    };
  }, [show, secrets, decryptSecrets]);

  // Values that were asked for and are not there yet keep their mask; one that could not be
  // decrypted says so once the rest has arrived.
  const display: ValueDisplay =
    !show || revealed === null ? "masked" : revealed.of === secrets ? "shown" : "revealing";

  return { values: show ? (revealed?.values ?? null) : null, display };
}
