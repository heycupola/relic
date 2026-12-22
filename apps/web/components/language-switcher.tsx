"use client";

import { useI18n } from "@/lib/i18n";
import {
  LOCALE_AUTO,
  LOCALE_NATIVE_NAMES,
  TRANSLATED_LOCALES,
  type Locale,
} from "@/lib/i18n/locales";
import { focusRing } from "@/lib/styles";

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { t, preference, setPreference } = useI18n();

  return (
    <label className={`inline-flex min-h-11 items-center ${compact ? "" : "gap-2"}`}>
      <span className="sr-only">{t("common.language")}</span>
      <select
        value={preference}
        aria-label={t("common.language")}
        onChange={(event) => {
          const value = event.target.value;
          void setPreference(value === LOCALE_AUTO ? LOCALE_AUTO : (value as Locale));
        }}
        className={`max-w-[9.5rem] truncate bg-transparent py-2 text-sm text-foreground/75 ${focusRing}`}
      >
        <option value={LOCALE_AUTO}>{t("common.automatic")}</option>
        {TRANSLATED_LOCALES.map((locale) => (
          <option key={locale} value={locale}>
            {LOCALE_NATIVE_NAMES[locale]}
          </option>
        ))}
      </select>
    </label>
  );
}
