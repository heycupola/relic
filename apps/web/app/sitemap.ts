import type { MetadataRoute } from "next";
import { getBlogPosts, getChangelogEntries } from "@/lib/content";
import { DEFAULT_LOCALE, LOCALES, LOCALIZED_PATHS, localizePath } from "@/lib/i18n/locales";
import {
  AGENTS_PATH,
  BLOG_PATH,
  CHANGELOG_PATH,
  CONTACT_PATH,
  DOWNLOAD_PATH,
  ENTERPRISE_PATH,
  getAbsoluteUrl,
  PUBLIC_SITE_ROUTES,
} from "@/lib/site";
import {
  AGENTS_UPDATED,
  CONTACT_UPDATED,
  DOWNLOAD_UPDATED,
  ENTERPRISE_UPDATED,
  LEGAL_PAGES,
} from "@/lib/site-copy";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, releases] = await Promise.all([getBlogPosts(), getChangelogEntries()]);
  const supported = releases.filter((release) => !release.deprecated);
  const dates = new Map<string, string>();
  dates.set(AGENTS_PATH, AGENTS_UPDATED);
  dates.set(DOWNLOAD_PATH, DOWNLOAD_UPDATED);
  dates.set(ENTERPRISE_PATH, ENTERPRISE_UPDATED);
  dates.set(CONTACT_PATH, CONTACT_UPDATED);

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

  const paths = new Set<string>([...PUBLIC_SITE_ROUTES, ...dates.keys()]);
  // A translation has the date of the page it translates. Each page names the addresses of its
  // other languages itself, so the sitemap only lists them.
  for (const path of LOCALIZED_PATHS) {
    for (const locale of LOCALES) {
      if (locale === DEFAULT_LOCALE) continue;
      const address = localizePath(path, locale);
      paths.add(address);
      const date = dates.get(path);
      if (date) dates.set(address, date);
    }
  }
  return Array.from(paths, (path) => ({
    url: getAbsoluteUrl(path),
    lastModified: dates.get(path),
  }));
}
