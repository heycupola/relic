/** Pulls the human message out of a ConvexError payload without exposing anything else. */
export function vaultErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && "message" in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === "string" && message.length > 0) return message;
    }
    if ("message" in error) {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.length > 0 && message !== "Server Error") {
        return message;
      }
    }
  }
  return fallback;
}
