import { describe, expect, test } from "bun:test";
import { AGENTS_PATH, CONTACT_PATH, DOWNLOAD_PATH, ENTERPRISE_PATH } from "../site";
import {
  DEFAULT_LOCALE,
  hreflang,
  isLocalizedPath,
  LOCALES,
  LOCALIZED_PATHS,
  localeRoute,
  localeSlug,
  localizePath,
  matchLocaleTag,
  matchPreferredLocale,
  parseAcceptLanguage,
  resolveLocale,
  splitLocalePath,
} from "./locales";

describe("locale matching", () => {
  test("falls back to US English when the language is unsupported", () => {
    expect(matchPreferredLocale(["hi-IN", "th"])).toBe(DEFAULT_LOCALE);
    expect(resolveLocale({ acceptLanguage: "hi,th;q=0.8" })).toBe("en-US");
  });

  test("selects a translated locale from the browser language", () => {
    expect(resolveLocale({ acceptLanguage: "ja-JP" })).toBe("ja");
    expect(resolveLocale({ acceptLanguage: "zh-CN" })).toBe("zh-Hans");
    expect(resolveLocale({ acceptLanguage: "fa-IR" })).toBe("fa");
    expect(resolveLocale({ acceptLanguage: "tr-TR" })).toBe("tr");
  });

  test("maps browser tags onto the supported catalog", () => {
    expect(matchLocaleTag("es-MX")).toBe("es");
    expect(matchLocaleTag("pt-PT")).toBe("pt-BR");
    expect(matchLocaleTag("zh-CN")).toBe("zh-Hans");
    expect(matchLocaleTag("zh-TW")).toBe("zh-Hans");
    expect(matchLocaleTag("fa-IR")).toBe("fa");
    expect(matchLocaleTag("ar-EG")).toBe("ar");
    expect(matchLocaleTag("en-GB")).toBe("en-US");
  });

  test("honors Accept-Language quality values and a saved cookie", () => {
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9,en;q=0.8")).toEqual(["fr-FR", "fr", "en"]);
    expect(resolveLocale({ acceptLanguage: "de-DE,de;q=0.9,en;q=0.8" })).toBe("de");
    expect(resolveLocale({ cookie: "fr", acceptLanguage: "de" })).toBe("fr");
    expect(resolveLocale({ cookie: "ja", acceptLanguage: "de" })).toBe("ja");
    expect(resolveLocale({ cookie: "auto", acceptLanguage: "tr-TR" })).toBe("tr");
    expect(resolveLocale({ cookie: "auto", acceptLanguage: "pt-PT" })).toBe("pt-BR");
  });
});

describe("localized addresses", () => {
  test("the home, download, agents, enterprise and contact pages have an address in each language", () => {
    expect([...LOCALIZED_PATHS]).toEqual([
      "/",
      DOWNLOAD_PATH,
      AGENTS_PATH,
      ENTERPRISE_PATH,
      CONTACT_PATH,
    ]);
    expect(localizePath("/", "de")).toBe("/de");
    expect(localizePath(DOWNLOAD_PATH, "pt-BR")).toBe("/pt-br/download");
    expect(localizePath(AGENTS_PATH, "zh-Hans")).toBe("/zh-hans/agents");
  });

  test("English and pages with one address keep the plain address", () => {
    expect(localizePath(DOWNLOAD_PATH, DEFAULT_LOCALE)).toBe(DOWNLOAD_PATH);
    expect(localizePath("/", null)).toBe("/");
    expect(localizePath("/blog", "de")).toBe("/blog");
    expect(localizePath("/download/mac", "de")).toBe("/download/mac");
    expect(localizePath("https://docs.withrelic.com/", "de")).toBe("https://docs.withrelic.com/");
    expect(isLocalizedPath("/dashboard")).toBe(false);
  });

  test("a fragment and a query stay at the end", () => {
    expect(localizePath("/#pricing", "fr")).toBe("/fr#pricing");
    expect(localizePath("/download#mac", "fr")).toBe("/fr/download#mac");
    expect(localizePath("/?ref=x", "fr")).toBe("/fr?ref=x");
  });

  test("an address splits into its language and its page", () => {
    expect(splitLocalePath("/de")).toEqual({ locale: "de", path: "/" });
    expect(splitLocalePath("/de/download")).toEqual({ locale: "de", path: "/download" });
    expect(splitLocalePath("/PT-BR/agents")).toEqual({ locale: "pt-BR", path: "/agents" });
    expect(splitLocalePath("/en")).toEqual({ locale: DEFAULT_LOCALE, path: "/" });
    expect(splitLocalePath("/")).toEqual({ locale: null, path: "/" });
    expect(splitLocalePath("/download")).toEqual({ locale: null, path: "/download" });
    // A word that starts like a language is a page of its own.
    expect(splitLocalePath("/development")).toEqual({ locale: null, path: "/development" });
    expect(splitLocalePath("/id-card")).toEqual({ locale: null, path: "/id-card" });
  });

  test("every language comes back from its own address", () => {
    for (const locale of LOCALES) {
      for (const path of LOCALIZED_PATHS) {
        const address = localizePath(path, locale);
        const split = splitLocalePath(address);
        expect(split.path).toBe(path);
        expect(split.locale).toBe(locale === DEFAULT_LOCALE ? null : locale);
      }
    }
  });

  test("an address shows a page, leads to the page's one address, or names no language", () => {
    expect(localeRoute("/de")).toEqual({ locale: "de", path: "/" });
    expect(localeRoute("/zh-hans/enterprise")).toEqual({ locale: "zh-Hans", path: "/enterprise" });
    // English is at the plain address.
    expect(localeRoute("/en")).toEqual({ redirect: "/" });
    expect(localeRoute("/en-us/download")).toEqual({ redirect: "/download" });
    // A language has one spelling.
    expect(localeRoute("/pt-BR")).toEqual({ redirect: "/pt-br" });
    expect(localeRoute("/DE/download")).toEqual({ redirect: "/de/download" });
    // A page with one address stays there.
    expect(localeRoute("/de/blog")).toEqual({ redirect: "/blog" });
    expect(localeRoute("/de/dashboard/settings")).toEqual({ redirect: "/dashboard/settings" });
    expect(localeRoute("/de/download/mac")).toEqual({ redirect: "/download/mac" });
    expect(localeRoute("/")).toBeNull();
    expect(localeRoute("/download")).toBeNull();
    expect(localeRoute("/api/auth/session")).toBeNull();
    expect(localeRoute("/pricing")).toBeNull();
  });

  test("each language has one slug and one name for search engines", () => {
    expect(new Set(LOCALES.map(localeSlug)).size).toBe(LOCALES.length);
    expect(new Set(LOCALES.map(hreflang)).size).toBe(LOCALES.length);
    expect(hreflang("en-US")).toBe("en");
    expect(hreflang("pt-BR")).toBe("pt");
    expect(hreflang("zh-Hans")).toBe("zh-Hans");
  });
});
