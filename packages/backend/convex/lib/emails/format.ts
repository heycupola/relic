const MAX_NAME_LENGTH = 64;

export function formatDate(time: number): string {
  return new Date(time).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
}

export function formatTime(time: number): string {
  const text = new Date(time).toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    hour12: false,
    timeZone: "UTC",
  });
  return `${text} UTC`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60 || minutes % 60 !== 0) return count(minutes, "minute");
  return count(minutes / 60, "hour");
}

export function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

/**
 * People choose these names and reasons, and some of them reach strangers. Keep one from filling
 * the email or reading as a link.
 */
export function plainText(text: string, maxLength = MAX_NAME_LENGTH): string {
  const plain = text.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/:\/\/|www\./gi, " ");
  return plain.length > maxLength ? `${plain.slice(0, maxLength)}...` : plain;
}

/** For the body: mail apps turn "example.com" into a link unless something splits it. */
export function unlinked(text: string, maxLength?: number): string {
  return plainText(text, maxLength).replace(/\.(?=[\p{L}\p{N}])/gu, ".\u200B");
}
