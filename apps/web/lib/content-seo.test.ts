import { describe, expect, mock, test } from "bun:test";
import { resolve } from "node:path";
import robots from "../app/robots";
import { recentUrls } from "../scripts/submit-indexnow";
import { entrySchema, getEntryMetadata } from "./content-seo";
import { matchingExcerpt, releaseSummary, releaseText } from "./release-text";
import { COMPARISON_PATH, getAbsoluteUrl, PUBLIC_SITE_ROUTES, SITE_URL } from "./site";

mock.module("server-only", () => ({}));

// Next runs in apps/web. Resolve the same content directory when Bun starts at the repo root.
async function loadContent() {
  const cwd = process.cwd();
  try {
    process.chdir(resolve(import.meta.dir, ".."));
    return await import("./content");
  } finally {
    process.chdir(cwd);
  }
}

const { getBlogPosts, getChangelogEntries } = await loadContent();
const { default: sitemap } = await import("../app/sitemap");
const bundledSources = (await import("./generated/content-sources.json")).default;
const [posts, releases] = await Promise.all([getBlogPosts(), getChangelogEntries()]);
const supported = releases.filter((entry) => !entry.deprecated);

describe("Public content discovery", () => {
  test("robots links to a unique sitemap of canonical pages and supported entries", async () => {
    expect(robots().sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(posts.length).toBeGreaterThan(0);
    expect(supported.length).toBeGreaterThan(0);
    expect(bundledSources.blog.length).toBeGreaterThan(0);
    expect(bundledSources.changelog.length).toBeGreaterThan(0);
    expect(bundledSources.changelog.some((entry) => entry.fileName.includes("v0-12-0"))).toBe(true);
    const entries = [...posts, ...supported];
    const expected = [...PUBLIC_SITE_ROUTES, ...entries.map((entry) => entry.href)].map(
      getAbsoluteUrl,
    );
    const pages = await sitemap();
    const urls = pages.map((page) => page.url);
    expect(urls.toSorted()).toEqual(expected.toSorted());
    expect(new Set(urls).size).toBe(urls.length);
    for (const url of urls) {
      expect(url).not.toMatch(/[#?]|\/(dashboard|onboarding|login|subscription|oauth|llms|api)\b/);
    }
    for (const entry of entries) {
      expect(pages).toContainEqual({
        url: getEntryMetadata(entry).alternates?.canonical,
        lastModified: entry.modifiedDate,
      });
    }
  });

  test("metadata, social cards, article schema and breadcrumbs point to the same document", () => {
    for (const entry of [...posts, ...releases]) {
      const url = getAbsoluteUrl(entry.href);
      const image = getAbsoluteUrl(entry.ogImagePath);
      const metadata = getEntryMetadata(entry);
      const index = entry.collection === "blog" || !entry.deprecated;
      expect(metadata.alternates?.canonical).toBe(url);
      expect(metadata.robots).toMatchObject({ index, follow: true });
      expect(metadata.openGraph).toMatchObject({
        url,
        type: "article",
        images: [{ url: image, width: 1200, height: 630 }],
      });
      expect(metadata.twitter?.images).toEqual(metadata.openGraph?.images);
      const [article, trail] = entrySchema(entry);
      expect(article).toMatchObject({
        "@type": entry.collection === "blog" ? "BlogPosting" : "TechArticle",
        url,
        image,
        datePublished: entry.isoDate,
        dateModified: entry.modifiedDate,
      });
      expect(trail?.itemListElement?.at(-1)).toMatchObject({ item: url, position: 3 });
    }
  });
});

describe("Search engine submission", () => {
  test("llms.txt and index.md link to a published comparison", () => {
    expect(posts.map((post) => post.href)).toContain(COMPARISON_PATH);
  });

  test("submits only pages that changed in the last three days", () => {
    const page = (path: string, date: string) =>
      `<url>\n<loc>${SITE_URL}${path}</loc>\n<lastmod>${date}</lastmod>\n</url>`;
    const sitemap = [
      page("/new", "2026-12-22"),
      page("/old", "2026-03-08"),
      `<url>\n<loc>${SITE_URL}/undated</loc>\n</url>`,
    ].join("\n");
    expect(recentUrls(sitemap, new Date("2026-12-23T12:00:00Z"))).toEqual([`${SITE_URL}/new`]);
  });
});

describe("Release previews", () => {
  const lead = "Select an application profile from the command line.";
  const notes = releaseText(
    `## Features\n- **${lead}**\n- Read \`RELIC_SITE_URL\` from the [vault](https://example.org).`,
  );

  test("repairs cut-off summaries without replacing an editor's description", () => {
    expect(releaseSummary("Select an application prof...", notes)).toBe(lead);
    expect(releaseSummary("**New** profiles.", notes)).toBe("New profiles.");
  });

  test("archived releases use the actual notes even without a summary", () => {
    expect(releaseSummary(null, notes)).toBe(lead);
    expect(releaseSummary(null, "Fix packaging on Windows")).toBe("Fix packaging on Windows");
    const long = releaseSummary(null, "Restore RELIC_SITE_URL ".repeat(10));
    expect(long.length).toBeLessThanOrEqual(180);
    expect(long).toEndWith("…");
  });

  test("search finds words beyond the summary and preserves literal names", () => {
    expect(matchingExcerpt(notes, "vault")).toContain("Read RELIC_SITE_URL from the vault.");
    expect(matchingExcerpt(notes, "relic_site_url")).toContain("RELIC_SITE_URL");
    expect(matchingExcerpt(notes, "example.org")).toBeNull();
  });
});
