import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCALES, catalogFolder } from "./locales";

const ROOT = join(import.meta.dir);
const FILES = [
  "account.json",
  "agents.json",
  "common.json",
  "contact.json",
  "dashboard.json",
  "download.json",
  "editorial.json",
  "enterprise.json",
  "home.json",
  "recovery.json",
  "settings.json",
  "team.json",
  "unlock-device.json",
  "usage.json",
  "vault.json",
];

function load(folder: string, file: string): Record<string, string> {
  return JSON.parse(readFileSync(join(ROOT, folder, file), "utf8")) as Record<string, string>;
}

describe("translation catalogs", () => {
  const english = Object.assign({}, ...FILES.map((file) => load("en", file)));
  const englishKeys = Object.keys(english).sort();

  test("keeps a complete catalog for every supported locale", () => {
    for (const locale of LOCALES) {
      const folder = catalogFolder(locale);
      expect(readdirSync(join(ROOT, folder)).sort()).toEqual([...FILES].sort());
      const messages = Object.assign({}, ...FILES.map((file) => load(folder, file)));
      expect(Object.keys(messages).sort()).toEqual(englishKeys);
      for (const key of englishKeys) {
        expect(messages[key]?.length).toBeGreaterThan(0);
        const englishTokens = [...english[key].matchAll(/\{(\w+)\}/g)]
          .map((match) => match[1])
          .sort();
        const localeTokens = [...messages[key].matchAll(/\{(\w+)\}/g)]
          .map((match) => match[1])
          .sort();
        expect(localeTokens).toEqual(englishTokens);
      }
      if (locale !== "en-US") {
        expect(messages["agents.checkPrompt"]).toBe(english["agents.checkPrompt"]);
        expect(messages["agents.reviewPrompt"]).toBe(english["agents.reviewPrompt"]);
      }
      if (locale !== "en-US") {
        expect(messages["common.login"]).not.toBe(english["common.login"]);
        expect(messages["home.headline"]).not.toBe(english["home.headline"]);
        const identical = englishKeys.filter((key) => messages[key] === english[key]).length;
        expect(identical).toBeLessThan(60);
      }
    }
  });
});
