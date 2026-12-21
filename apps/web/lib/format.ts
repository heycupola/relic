import { useMemo } from "react";
import { useI18n } from "@/lib/i18n";
import english from "@/lib/i18n/en/dashboard.json";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function createFormat(
  locale?: string,
  t: (key: keyof typeof english) => string = (key) => english[key],
) {
  const date = { year: "numeric", month: "short", day: "numeric" } as const;
  const clock = { hour: "2-digit", minute: "2-digit" } as const;
  const day = { weekday: "short", month: "short", day: "numeric" } as const;
  const calendarDate = new Intl.DateTimeFormat(locale, date);
  const dateTime = new Intl.DateTimeFormat(locale, { ...date, ...clock });
  const clockTime = new Intl.DateTimeFormat(locale, clock);
  const dayThisYear = new Intl.DateTimeFormat(locale, day);
  const dayOtherYear = new Intl.DateTimeFormat(locale, { ...day, year: "numeric" });
  const relative = new Intl.RelativeTimeFormat(locale ?? "en", { style: "narrow" });
  const days = new Intl.NumberFormat(locale, { style: "unit", unit: "day", unitDisplay: "narrow" });

  function formatDate(timestamp: number): string {
    return calendarDate.format(timestamp);
  }

  function formatTimeAgo(timestamp: number, now = Date.now()): string {
    const diff = Math.max(0, now - timestamp);
    if (diff < MINUTE) return t("dashboard.time.justNow");
    if (diff < HOUR) return relative.format(-Math.floor(diff / MINUTE), "minute");
    if (diff < DAY) return relative.format(-Math.floor(diff / HOUR), "hour");
    if (diff < 30 * DAY) return relative.format(-Math.floor(diff / DAY), "day");
    return formatDate(timestamp);
  }

  function formatDateTime(timestamp: number): string {
    return dateTime.format(timestamp);
  }

  function formatClockTime(timestamp: number): string {
    return clockTime.format(timestamp);
  }

  /** Group activity by local calendar day, including across daylight saving changes. */
  function formatDayLabel(timestamp: number, now = Date.now()): string {
    const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);
    const elapsed = Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY);
    if (elapsed === 0) return t("dashboard.time.today");
    if (elapsed === 1) return t("dashboard.time.yesterday");
    const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
    return (sameYear ? dayThisYear : dayOtherYear).format(timestamp);
  }

  return {
    formatTimeAgo,
    formatDate,
    formatDateTime,
    formatClockTime,
    formatDayLabel,
    formatDays: days.format,
  };
}

// Keep standalone callers on the runtime's date locale and the original English labels.
export const { formatTimeAgo, formatDate, formatDateTime, formatClockTime, formatDayLabel } =
  createFormat();

export function useFormat() {
  const { locale, t } = useI18n();
  return useMemo(() => createFormat(locale, t), [locale, t]);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
