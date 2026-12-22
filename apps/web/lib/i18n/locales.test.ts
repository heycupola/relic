import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LOCALE,
  matchLocaleTag,
  matchPreferredLocale,
  parseAcceptLanguage,
  resolveLocale,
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
