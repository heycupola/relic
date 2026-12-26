import "server-only";

import type { LocalizedPage } from "./content-seo";
import { DEFAULT_LOCALE } from "./i18n/locales";
import type { MessageKey } from "./i18n/messages";
import { getUrlTranslator } from "./i18n/server";
import { SITE_NAME } from "./site";

/**
 * A page in the language of the address it is read at: the English text at /download, and the
 * German text of the page itself at /de/download.
 */
export async function localizedPage(
  english: Omit<LocalizedPage, "locale" | "home">,
  keys: { name: MessageKey; description: MessageKey },
): Promise<LocalizedPage> {
  const translated = await getUrlTranslator();
  if (!translated) return { ...english, locale: DEFAULT_LOCALE, home: "Home" };
  const { locale, t } = translated;
  const name = t(keys.name);
  return {
    path: english.path,
    locale,
    name,
    title: name.includes(SITE_NAME) ? name : `${name} — ${SITE_NAME}`,
    description: t(keys.description),
    home: t("common.home"),
  };
}
