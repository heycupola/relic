import account from "./en/account.json";
import agents from "./en/agents.json";
import common from "./en/common.json";
import contact from "./en/contact.json";
import dashboard from "./en/dashboard.json";
import download from "./en/download.json";
import editorial from "./en/editorial.json";
import enterprise from "./en/enterprise.json";
import home from "./en/home.json";
import recovery from "./en/recovery.json";
import settings from "./en/settings.json";
import team from "./en/team.json";
import unlockDevice from "./en/unlock-device.json";
import usage from "./en/usage.json";
import vault from "./en/vault.json";
import { catalogFolder, DEFAULT_LOCALE, type Locale } from "./locales";

export const englishMessages = {
  ...account,
  ...agents,
  ...common,
  ...contact,
  ...dashboard,
  ...download,
  ...editorial,
  ...enterprise,
  ...home,
  ...recovery,
  ...settings,
  ...team,
  ...unlockDevice,
  ...usage,
  ...vault,
};

export type MessageKey = keyof typeof englishMessages;
export type Messages = Record<MessageKey, string>;

const CATALOGS = [
  "account",
  "agents",
  "common",
  "contact",
  "dashboard",
  "download",
  "editorial",
  "enterprise",
  "home",
  "recovery",
  "settings",
  "team",
  "unlock-device",
  "usage",
  "vault",
] as const;

async function importCatalog(folder: string, name: (typeof CATALOGS)[number]) {
  switch (folder) {
    case "en":
      return (await import(`./en/${name}.json`)).default as Record<string, string>;
    case "es":
      return (await import(`./es/${name}.json`)).default as Record<string, string>;
    case "de":
      return (await import(`./de/${name}.json`)).default as Record<string, string>;
    case "ja":
      return (await import(`./ja/${name}.json`)).default as Record<string, string>;
    case "fr":
      return (await import(`./fr/${name}.json`)).default as Record<string, string>;
    case "pt-BR":
      return (await import(`./pt-BR/${name}.json`)).default as Record<string, string>;
    case "ru":
      return (await import(`./ru/${name}.json`)).default as Record<string, string>;
    case "it":
      return (await import(`./it/${name}.json`)).default as Record<string, string>;
    case "nl":
      return (await import(`./nl/${name}.json`)).default as Record<string, string>;
    case "pl":
      return (await import(`./pl/${name}.json`)).default as Record<string, string>;
    case "tr":
      return (await import(`./tr/${name}.json`)).default as Record<string, string>;
    case "id":
      return (await import(`./id/${name}.json`)).default as Record<string, string>;
    case "zh-Hans":
      return (await import(`./zh-Hans/${name}.json`)).default as Record<string, string>;
    case "fa":
      return (await import(`./fa/${name}.json`)).default as Record<string, string>;
    case "cs":
      return (await import(`./cs/${name}.json`)).default as Record<string, string>;
    case "vi":
      return (await import(`./vi/${name}.json`)).default as Record<string, string>;
    case "ko":
      return (await import(`./ko/${name}.json`)).default as Record<string, string>;
    case "ar":
      return (await import(`./ar/${name}.json`)).default as Record<string, string>;
    case "uk":
      return (await import(`./uk/${name}.json`)).default as Record<string, string>;
    case "hu":
      return (await import(`./hu/${name}.json`)).default as Record<string, string>;
    case "sv":
      return (await import(`./sv/${name}.json`)).default as Record<string, string>;
    default:
      return (await import(`./en/${name}.json`)).default as Record<string, string>;
  }
}

function mergeMessages(parts: Record<string, string>[]): Messages {
  return { ...englishMessages, ...Object.assign({}, ...parts) };
}

export async function loadMessages(locale: Locale): Promise<Messages> {
  if (locale === DEFAULT_LOCALE) return englishMessages;
  try {
    const folder = catalogFolder(locale);
    const parts = await Promise.all(CATALOGS.map((name) => importCatalog(folder, name)));
    return mergeMessages(parts);
  } catch {
    return englishMessages;
  }
}

export function translateFrom(
  messages: Messages,
  key: MessageKey,
  values?: Record<string, string | number | null | undefined>,
): string {
  const template = messages[key] ?? englishMessages[key];
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (token, name: string) => {
    const value = values[name];
    return value == null ? token : String(value);
  });
}
