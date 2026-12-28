export const DEFAULT_LOCALE = "en-US" as const;
export const LOCALE_COOKIE = "relic-locale";
export const LOCALE_AUTO = "auto";
/** The request header in which the proxy tells a page the language of a localized address. */
export const LOCALE_HEADER = "x-relic-locale";

export const LOCALES = [
  "en-US",
  "es",
  "de",
  "ja",
  "fr",
  "pt-BR",
  "ru",
  "it",
  "nl",
  "pl",
  "tr",
  "id",
  "zh-Hans",
  "fa",
  "cs",
  "vi",
  "ko",
  "ar",
  "uk",
  "hu",
  "sv",
] as const;

export type Locale = (typeof LOCALES)[number];

/** Locales with complete catalogs. */
export const TRANSLATED_LOCALES = LOCALES;

export const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
  "en-US": "English",
  es: "Español",
  de: "Deutsch",
  ja: "日本語",
  fr: "Français",
  "pt-BR": "Português",
  ru: "Русский",
  it: "Italiano",
  nl: "Nederlands",
  pl: "Polski",
  tr: "Türkçe",
  id: "Indonesia",
  "zh-Hans": "简体中文",
  fa: "فارسی",
  cs: "Čeština",
  vi: "Tiếng Việt",
  ko: "한국어",
  ar: "العربية",
  uk: "Українська",
  hu: "Magyar",
  sv: "Svenska",
};

const RTL_LOCALES = new Set<Locale>(["ar", "fa"]);

const LANGUAGE_ALIASES: Record<string, Locale> = {
  en: "en-US",
  es: "es",
  de: "de",
  ja: "ja",
  fr: "fr",
  pt: "pt-BR",
  ru: "ru",
  it: "it",
  nl: "nl",
  pl: "pl",
  tr: "tr",
  id: "id",
  zh: "zh-Hans",
  fa: "fa",
  cs: "cs",
  vi: "vi",
  ko: "ko",
  ar: "ar",
  uk: "uk",
  hu: "hu",
  sv: "sv",
};

export function isLocale(value: string | null | undefined): value is Locale {
  return !!value && (LOCALES as readonly string[]).includes(value);
}

export function localeDirection(locale: Locale): "rtl" | "ltr" {
  return RTL_LOCALES.has(locale) ? "rtl" : "ltr";
}

export function htmlLang(locale: Locale): string {
  return locale;
}

/** Catalog folder for a locale. English files stay under `en/`. */
export function catalogFolder(locale: Locale): string {
  return locale === "en-US" ? "en" : locale;
}

function canonicalize(tag: string): string {
  return tag.trim().replaceAll("_", "-");
}

export function matchLocaleTag(tag: string): Locale | null {
  const normalized = canonicalize(tag);
  if (!normalized || normalized === "*") return null;
  if (isLocale(normalized)) return normalized;

  const lower = normalized.toLowerCase();
  if (lower === "en" || lower.startsWith("en-")) return "en-US";
  if (lower === "pt" || lower.startsWith("pt-")) return "pt-BR";
  if (lower === "zh" || lower.startsWith("zh-")) return "zh-Hans";

  const language = lower.split("-")[0] ?? "";
  return LANGUAGE_ALIASES[language] ?? null;
}

export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part) => {
      const [rawTag, ...params] = part.trim().split(";");
      const tag = rawTag?.trim() ?? "";
      const qParam = params.find((param) => param.trim().startsWith("q="));
      const q = qParam ? Number(qParam.trim().slice(2)) : 1;
      return { tag, q: Number.isFinite(q) ? q : 0 };
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((entry) => entry.tag);
}

/**
 * The pages that have an address in each language, such as /de/download. A search engine reads a
 * page without a browser language, so it finds a translation only at an address of its own. Every
 * other page has one address and follows the reader's language.
 */
export const LOCALIZED_PATHS = ["/", "/download", "/agents", "/enterprise", "/contact"] as const;

export function isLocalizedPath(path: string): boolean {
  return (LOCALIZED_PATHS as readonly string[]).includes(path);
}

/** The first part of a localized address. English has none: it stays at the plain address. */
export function localeSlug(locale: Locale): string {
  return locale.toLowerCase();
}

const LOCALE_BY_SLUG = new Map<string, Locale>([
  ...LOCALES.map((locale) => [localeSlug(locale), locale] as const),
  // The short form that someone may type for English.
  ["en", DEFAULT_LOCALE],
]);

/**
 * Splits "/de/download" into German and "/download". A path that starts with no language keeps
 * `locale` null and comes back as it is.
 */
export function splitLocalePath(pathname: string): { locale: Locale | null; path: string } {
  const [first = "", ...rest] = pathname.split("/").filter(Boolean);
  const locale = LOCALE_BY_SLUG.get(first.toLowerCase()) ?? null;
  return locale ? { locale, path: `/${rest.join("/")}` } : { locale: null, path: pathname };
}

/**
 * The address of a page in a language. English, and a page that has one address, keep theirs.
 * A query and a fragment stay at the end.
 */
export function localizePath(href: string, locale: Locale | null | undefined): string {
  if (!locale || locale === DEFAULT_LOCALE) return href;
  const end = href.search(/[?#]/);
  const path = end < 0 ? href : href.slice(0, end);
  if (!isLocalizedPath(path)) return href;
  return `/${localeSlug(locale)}${path === "/" ? "" : path}${end < 0 ? "" : href.slice(end)}`;
}

/**
 * What an address asks for: the page at `path` in `locale`, a redirect to the one address of
 * that page, or null when the address names no language.
 */
export function localeRoute(
  pathname: string,
): { locale: Locale; path: string } | { redirect: string } | null {
  const { locale, path } = splitLocalePath(pathname);
  if (!locale) return null;
  // English, and a page that has one address, live at the address without a language. A
  // language in capitals leads to its one spelling.
  const address =
    locale !== DEFAULT_LOCALE && isLocalizedPath(path) ? localizePath(path, locale) : path;
  return address === pathname ? { locale, path } : { redirect: address };
}

/**
 * The name that search engines know a language by. Each language has one translation, so the
 * region is left out: the Portuguese pages are for every reader of Portuguese.
 */
export function hreflang(locale: Locale) {
  if (locale === "en-US") return "en";
  if (locale === "pt-BR") return "pt";
  return locale;
}

export function isTranslatedLocale(locale: Locale): boolean {
  return (TRANSLATED_LOCALES as readonly string[]).includes(locale);
}

export function matchPreferredLocale(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const matched = matchLocaleTag(tag);
    if (matched && isTranslatedLocale(matched)) return matched;
  }
  return DEFAULT_LOCALE;
}

export function resolveLocale(options: {
  cookie?: string | null;
  acceptLanguage?: string | null;
  languages?: readonly string[] | null;
}): Locale {
  if (isLocale(options.cookie) && isTranslatedLocale(options.cookie)) return options.cookie;
  if (options.languages?.length) return matchPreferredLocale(options.languages);
  return matchPreferredLocale(parseAcceptLanguage(options.acceptLanguage));
}
