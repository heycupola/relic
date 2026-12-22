import { cookies, headers } from "next/headers";
import { isLocale, LOCALE_AUTO, LOCALE_COOKIE, resolveLocale, type Locale } from "./locales";
import { loadMessages, type Messages } from "./messages";

export async function getRequestI18n(): Promise<{
  locale: Locale;
  preference: Locale | typeof LOCALE_AUTO;
  messages: Messages;
}> {
  const cookieStore = await cookies();
  const headerStore = await headers();
  const cookie = cookieStore.get(LOCALE_COOKIE)?.value;
  const preference = isLocale(cookie) ? cookie : LOCALE_AUTO;
  const locale = resolveLocale({
    cookie,
    acceptLanguage: headerStore.get("accept-language"),
  });
  return { locale, preference, messages: await loadMessages(locale) };
}
