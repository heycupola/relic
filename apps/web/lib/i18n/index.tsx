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
  resolveLocale,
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
  t: Translate;
  messages: Messages;
  setPreference: (preference: Locale | typeof LOCALE_AUTO) => Promise<void>;
}

const fallback: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  preference: LOCALE_AUTO,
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
  messages,
  children,
}: {
  locale: Locale;
  preference: Locale | typeof LOCALE_AUTO;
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

  const setPreference = useCallback(async (next: Locale | typeof LOCALE_AUTO) => {
    writeLocaleCookie(next);
    const resolved = next === LOCALE_AUTO ? browserLocale() : next;
    const nextMessages = await loadMessages(resolved);
    setCurrentPreference(next);
    setCurrentLocale(resolved);
    setCurrentMessages(nextMessages);
    applyDocumentLocale(resolved);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: currentLocale,
      preference: currentPreference,
      messages: currentMessages,
      t,
      setPreference,
    }),
    [currentLocale, currentPreference, currentMessages, t, setPreference],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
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
