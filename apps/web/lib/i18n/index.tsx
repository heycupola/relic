import { Fragment, type ReactNode } from "react";
import account from "./en/account.json";
import agents from "./en/agents.json";
import common from "./en/common.json";
import dashboard from "./en/dashboard.json";
import editorial from "./en/editorial.json";
import home from "./en/home.json";
import settings from "./en/settings.json";

const messages = {
  ...account,
  ...agents,
  ...common,
  ...dashboard,
  ...editorial,
  ...home,
  ...settings,
};

export type MessageKey = keyof typeof messages;

/** String substitutions for `t()`. Rich nodes belong in `<Trans>`. */
export type TranslationValues = Record<string, string | number | null | undefined>;

export type Translate = (key: MessageKey, values?: TranslationValues) => string;

function replace(template: string, values: TranslationValues | undefined): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (token, name: string) => {
    const value = values[name];
    return value == null ? token : String(value);
  });
}

export function translate(key: MessageKey, values?: TranslationValues): string {
  return replace(messages[key], values);
}

const english = {
  locale: "en-US",
  t: translate,
};

/** English catalogs only. Call sites render without a locale switcher. */
export function useI18n() {
  return english;
}

export function Trans({ id, values }: { id: MessageKey; values?: Record<string, ReactNode> }) {
  const template = messages[id];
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
