import { cookies, headers } from "next/headers";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_AUTO,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  resolveLocale,
  type Locale,
} from "./locales";
import { loadMessages, type MessageKey, type Messages, translateFrom } from "./messages";

/** The language of a localized address such as /de, or null at an address that names none. */
export async function getUrlLocale(): Promise<Locale | null> {
  const fromUrl = (await headers()).get(LOCALE_HEADER);
  return isLocale(fromUrl) && fromUrl !== DEFAULT_LOCALE ? fromUrl : null;
}

export async function getRequestI18n(): Promise<{
  locale: Locale;
  preference: Locale | typeof LOCALE_AUTO;
  urlLocale: Locale | null;
  messages: Messages;
}> {
  const [cookieStore, headerStore, urlLocale] = await Promise.all([
    cookies(),
    headers(),
    getUrlLocale(),
  ]);
  const cookie = cookieStore.get(LOCALE_COOKIE)?.value;
  // The address decides before the saved choice and the browser do.
  const preference = urlLocale ?? (isLocale(cookie) ? cookie : LOCALE_AUTO);
  const locale =
    urlLocale ??
    resolveLocale({
      cookie,
      acceptLanguage: headerStore.get("accept-language"),
    });
  return { locale, preference, urlLocale, messages: await loadMessages(locale) };
}

/**
 * The text of a page at the address of a language, for what the server writes outside the page
 * itself: the title, the description and the structured data. Null at the plain address, where
 * those are the English ones whatever language the reader's browser asks for.
 */
export async function getUrlTranslator(): Promise<{
  locale: Locale;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
} | null> {
  const locale = await getUrlLocale();
  if (!locale) return null;
  const messages = await loadMessages(locale);
  return { locale, t: (key, values) => translateFrom(messages, key, values) };
}
