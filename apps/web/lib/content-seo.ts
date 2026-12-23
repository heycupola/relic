import type { Metadata } from "next";
import type { ContentEntry } from "./content";
import {
  BLOG_DESCRIPTION,
  BLOG_PATH,
  BLOG_TITLE,
  CHANGELOG_DESCRIPTION,
  CHANGELOG_PATH,
  CHANGELOG_TITLE,
  getAbsoluteUrl,
  ogImagePath,
  SITE_AUTHOR,
  SITE_AUTHOR_URL,
  SITE_NAME,
  SITE_TWITTER_HANDLE,
  SITE_URL,
} from "./site";
import { LEGAL_PAGES, type LegalSlug } from "./site-copy";

interface PageInfo {
  path: string;
  title: string;
  description: string;
  imagePath: string;
  entry?: ContentEntry;
}

export function pageMetadata({ path, title, description, imagePath, entry }: PageInfo): Metadata {
  const url = getAbsoluteUrl(path);
  const image = {
    url: getAbsoluteUrl(imagePath),
    width: 1200,
    height: 630,
    type: "image/png",
    alt: title,
  };
  const post = entry?.collection === "blog" ? entry : undefined;
  const archived = entry?.collection === "changelog" && entry.deprecated;
  return {
    title: { absolute: title },
    description,
    ...(post && { authors: [{ name: post.author }] }),
    alternates: {
      canonical: url,
      ...(path === "/" && { types: { "text/markdown": getAbsoluteUrl("/index.md") } }),
    },
    robots: archived
      ? { index: false, follow: true }
      : { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    openGraph: {
      ...(entry
        ? {
            type: "article",
            publishedTime: entry.isoDate,
            modifiedTime: entry.modifiedDate,
            authors: [post?.author ?? SITE_NAME],
            section: post?.category ?? CHANGELOG_TITLE,
            tags: entry.tags,
          }
        : { type: "website" }),
      url,
      locale: "en_US",
      siteName: SITE_NAME,
      title,
      description,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      creator: SITE_TWITTER_HANDLE,
      site: SITE_TWITTER_HANDLE,
      images: [image],
    },
  };
}

export function getBlogMetadata() {
  return pageMetadata({
    path: BLOG_PATH,
    title: "Relic Blog — Secrets management and engineering",
    description: BLOG_DESCRIPTION,
    imagePath: ogImagePath("blog-index"),
  });
}

export function getChangelogMetadata() {
  return pageMetadata({
    path: CHANGELOG_PATH,
    title: "Relic Changelog — CLI releases and updates",
    description: CHANGELOG_DESCRIPTION,
    imagePath: ogImagePath("changelog-index"),
  });
}

export function getLegalMetadata(slug: LegalSlug) {
  const page = LEGAL_PAGES[slug];
  return pageMetadata({
    path: `/${slug}`,
    title: `${page.title} — ${SITE_NAME}`,
    description: page.description,
    imagePath: ogImagePath(slug),
  });
}

// Consecutive patch releases sometimes share the same first sentence.
function entryDescription(entry: ContentEntry) {
  if (entry.collection === "blog") return entry.description;
  return `Relic ${entry.version}${entry.deprecated ? " (deprecated)" : ""}: ${entry.description}`;
}

export function getEntryMetadata(entry: ContentEntry) {
  return pageMetadata({
    path: entry.href,
    title:
      entry.collection === "blog"
        ? `${entry.title} — ${SITE_NAME}`
        : `Relic ${entry.version} release notes${entry.deprecated ? " (deprecated)" : ""}`,
    description: entryDescription(entry),
    imagePath: entry.ogImagePath,
    entry,
  });
}

export const publisher = {
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME,
  url: SITE_URL,
  logo: { "@type": "ImageObject", url: getAbsoluteUrl("/apple-icon.png"), width: 180, height: 180 },
};

/** Posts without a personal byline are credited to the company. */
export function authorSchema(name: string) {
  return name === SITE_AUTHOR
    ? { "@type": "Organization", name, url: SITE_AUTHOR_URL }
    : { "@type": "Person", name };
}

export function breadcrumbs(...pages: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "/" }, ...pages].map(({ name, path }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: getAbsoluteUrl(path),
    })),
  };
}

export function entrySchema(entry: ContentEntry) {
  const blog = entry.collection === "blog";
  const name = blog ? BLOG_TITLE : CHANGELOG_TITLE;
  const path = blog ? BLOG_PATH : CHANGELOG_PATH;
  const url = getAbsoluteUrl(entry.href);
  return [
    {
      "@context": "https://schema.org",
      "@type": blog ? "BlogPosting" : "TechArticle",
      headline: blog ? entry.title : `Relic ${entry.version}`,
      description: entryDescription(entry),
      url,
      mainEntityOfPage: url,
      isPartOf: { "@type": blog ? "Blog" : "CollectionPage", url: getAbsoluteUrl(path) },
      inLanguage: "en-US",
      datePublished: entry.isoDate,
      dateModified: entry.modifiedDate,
      author: blog ? authorSchema(entry.author) : publisher,
      publisher,
      image: getAbsoluteUrl(entry.ogImagePath),
      articleSection: blog ? entry.category : name,
      keywords: entry.tags.join(", "),
    },
    breadcrumbs({ name, path }, { name: blog ? entry.title : entry.version, path: entry.href }),
  ];
}
