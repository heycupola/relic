"use client";

import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import {
  DEFAULT_LOCALE,
  htmlLang,
  LOCALE_AUTO,
  LOCALE_COOKIE,
  localeDirection,
  localizePath,
  resolveLocale,
  splitLocalePath,
  type Locale,
} from "./locales";
import {
  englishMessages,
  loadMessages,
  type MessageKey,
  type Messages,
  translateFrom,
} from "./messages";

export type { MessageKey } from "./messages";

/** String substitutions for `t()`. Rich nodes belong in `<Trans>`. */
export type TranslationValues = Record<string, string | number | null | undefined>;

export type Translate = (key: MessageKey, values?: TranslationValues) => string;

interface I18nContextValue {
  locale: Locale;
  preference: Locale | typeof LOCALE_AUTO;
  /** The language of the localized address the reader came in on, such as /de. */
  urlLocale: Locale | null;
  t: Translate;
  messages: Messages;
  setPreference: (preference: Locale | typeof LOCALE_AUTO) => Promise<void>;
}

const fallback: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  preference: LOCALE_AUTO,
  urlLocale: null,
  messages: englishMessages,
  t: (key, values) => translateFrom(englishMessages, key, values),
  setPreference: async () => {},
};

const I18nContext = createContext<I18nContextValue>(fallback);

function writeLocaleCookie(value: string) {
  document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function applyDocumentLocale(locale: Locale) {
  document.documentElement.lang = htmlLang(locale);
  document.documentElement.dir = localeDirection(locale);
}

function browserLocale(): Locale {
  const languages = navigator.languages?.length ? [...navigator.languages] : [navigator.language];
  return resolveLocale({ languages });
}

export function I18nProvider({
  locale,
  preference,
  urlLocale = null,
  messages,
  children,
}: {
  locale: Locale;
  preference: Locale | typeof LOCALE_AUTO;
  urlLocale?: Locale | null;
  messages: Messages;
  children: ReactNode;
}) {
  const [currentLocale, setCurrentLocale] = useState(locale);
  const [currentPreference, setCurrentPreference] = useState(preference);
  const [currentMessages, setCurrentMessages] = useState(messages);

  const t = useCallback<Translate>(
    (key, values) => translateFrom(currentMessages, key, values),
    [currentMessages],
  );

  const setPreference = useCallback(
    async (next: Locale | typeof LOCALE_AUTO) => {
      writeLocaleCookie(next);
      if (urlLocale) {
        // The reader came in on the address of a language, and the pages they have seen since
        // are kept in it. So the choice loads the page again: at the address of the new language,
        // or at the plain address for English and for the browser's language.
        if (next === urlLocale) return;
        const { pathname, search, hash } = window.location;
        const address = localizePath(
          splitLocalePath(pathname).path,
          next === LOCALE_AUTO ? null : next,
        );
        if (address === pathname) window.location.reload();
        else window.location.assign(`${address}${search}${hash}`);
        return;
      }
      const resolved = next === LOCALE_AUTO ? browserLocale() : next;
      const nextMessages = await loadMessages(resolved);
      setCurrentPreference(next);
      setCurrentLocale(resolved);
      setCurrentMessages(nextMessages);
      applyDocumentLocale(resolved);
    },
    [urlLocale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: currentLocale,
      preference: currentPreference,
      urlLocale,
      messages: currentMessages,
      t,
      setPreference,
    }),
    [currentLocale, currentPreference, urlLocale, currentMessages, t, setPreference],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/**
 * Turns the address of a page into its address in the language the reader came in on. A reader
 * who came in on /de goes on to /de/download, so the pages of one language link to each other.
 */
export function useLocalePath() {
  const { urlLocale } = useI18n();
  return useCallback((href: string) => localizePath(href, urlLocale), [urlLocale]);
}

export function Trans({ id, values }: { id: MessageKey; values?: Record<string, ReactNode> }) {
  const { messages } = useI18n();
  const template = messages[id] ?? englishMessages[id];
  if (!values) return template;
  const parts: ReactNode[] = [];
  const pattern = /\{(\w+)\}/g;
  let last = 0;
  let index = 0;
  for (const match of template.matchAll(pattern)) {
    const token = match[0];
    const name = match[1] ?? "";
    const start = match.index;
    if (start > last) parts.push(template.slice(last, start));
    const value = values[name];
    parts.push(<Fragment key={`${name}-${index}`}>{value == null ? token : value}</Fragment>);
    last = start + token.length;
    index += 1;
  }
  if (index === 0) return template;
  if (last < template.length) parts.push(template.slice(last));
  return parts;
}
