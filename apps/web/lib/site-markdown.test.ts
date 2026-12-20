import { describe, expect, test } from "bun:test";
import { GET as getMarkdown } from "../app/index.md/route";
import { GET as getIndex } from "../app/llms.txt/route";
import { PRO_PRICE_LABEL } from "./plans";
import { SITE_URL } from "./site";
import { INSTALL_METHODS, WORKFLOWS } from "./site-copy";
import { INDEX_MARKDOWN } from "./site-markdown";

describe("Relic for LLMs", () => {
  test("the raw document matches the reader and includes the current CLI and plans", async () => {
    const response = getMarkdown();
    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const text = await response.text();
    expect(text).toBe(INDEX_MARKDOWN);
    expect(text.startsWith("# Relic\n")).toBe(true);
    for (const { command } of [...INSTALL_METHODS, ...WORKFLOWS]) {
      expect(text).toContain(`\`${command}\``);
    }
    expect(text).toContain(PRO_PRICE_LABEL);
  });

  test("llms.txt points to the raw page and all document links work outside the site", async () => {
    const response = getIndex();
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const index = await response.text();
    expect(index).toContain(`(${SITE_URL}/index.md)`);
    for (const [, href] of `${index}\n${INDEX_MARKDOWN}`.matchAll(/\]\(([^)]+)\)/g)) {
      expect(new URL(href!).protocol).toBe("https:");
    }
  });
});
