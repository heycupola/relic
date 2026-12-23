import type { MetadataRoute } from "next";
import { getBlogPosts, getChangelogEntries } from "@/lib/content";
import {
  AGENTS_PATH,
  BLOG_PATH,
  CHANGELOG_PATH,
  DOWNLOAD_PATH,
  ENTERPRISE_PATH,
  getAbsoluteUrl,
  PUBLIC_SITE_ROUTES,
} from "@/lib/site";
import { AGENTS_UPDATED, DOWNLOAD_UPDATED, ENTERPRISE_UPDATED, LEGAL_PAGES } from "@/lib/site-copy";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, releases] = await Promise.all([getBlogPosts(), getChangelogEntries()]);
  const supported = releases.filter((release) => !release.deprecated);
  const dates = new Map<string, string>();
  dates.set(AGENTS_PATH, AGENTS_UPDATED);
  dates.set(DOWNLOAD_PATH, DOWNLOAD_UPDATED);
  dates.set(ENTERPRISE_PATH, ENTERPRISE_UPDATED);

  for (const [slug, page] of Object.entries(LEGAL_PAGES)) {
    dates.set(`/${slug}`, page.updated);
  }
  // Use actual content dates, never the build timestamp. The homepage links
  // to the newest supported release and changes alongside it.
  if (supported[0]) dates.set("/", supported[0].isoDate);
  for (const entry of [...posts, ...supported]) {
    dates.set(entry.href, entry.modifiedDate);
    const index = entry.collection === "blog" ? BLOG_PATH : CHANGELOG_PATH;
    if (entry.modifiedDate > (dates.get(index) ?? "")) dates.set(index, entry.modifiedDate);
  }

  const paths = new Set([...PUBLIC_SITE_ROUTES, ...dates.keys()]);
  return Array.from(paths, (path) => ({
    url: getAbsoluteUrl(path),
    lastModified: dates.get(path),
  }));
}
