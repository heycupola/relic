import { ArrowRight, Rss } from "lucide-react";
import type { Metadata } from "next";
import { ContentEmptyState } from "@/components/content-empty-state";
import { ContentHero, ContentRegion } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { PostList } from "@/components/post-list";
import { getBlogPosts } from "@/lib/content";
import { breadcrumbs, getBlogMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import {
  BLOG_DESCRIPTION,
  BLOG_FEED_PATH,
  BLOG_PATH,
  BLOG_TITLE,
  CHANGELOG_PATH,
  getAbsoluteUrl,
} from "@/lib/site";

export const metadata: Metadata = getBlogMetadata();

export default async function BlogPage() {
  const posts = await getBlogPosts();
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "Blog",
      name: `Relic ${BLOG_TITLE}`,
      description: BLOG_DESCRIPTION,
      url: getAbsoluteUrl(BLOG_PATH),
      inLanguage: "en-US",
      publisher,
      ...(posts.length > 0
        ? {
            blogPost: posts.map((post) => ({
              "@type": "BlogPosting",
              headline: post.title,
              description: post.description,
              author: { "@type": "Person", name: post.author },
              url: getAbsoluteUrl(post.href),
              image: getAbsoluteUrl(post.ogImagePath),
              datePublished: post.isoDate,
              dateModified: post.modifiedDate,
            })),
          }
        : {}),
    },
    breadcrumbs({ name: BLOG_TITLE, path: BLOG_PATH }),
  ];

  return (
    <ContentPageShell>
      <JsonLd data={structuredData} />
      <ContentHero
        artwork="book"
        title={<Trans id="common.blog" />}
        description={<Trans id="editorial.blogDescription" />}
        ariaLabelId="editorial.blogResources"
        links={[
          {
            href: BLOG_FEED_PATH,
            label: <Trans id="editorial.rssFeed" />,
            icon: <Rss className="h-4 w-4" aria-hidden="true" />,
          },
          {
            href: CHANGELOG_PATH,
            label: <Trans id="common.changelog" />,
            icon: <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />,
          },
        ]}
      />

      <ContentRegion as="section" ariaLabelId="editorial.posts" className="border-b border-border">
        <div className="site-container">
          {posts.length === 0 ? (
            <ContentEmptyState
              title={<Trans id="editorial.noPosts" />}
              description={<Trans id="editorial.noPostsDescription" />}
              actions={[
                { href: CHANGELOG_PATH, label: <Trans id="common.changelog" /> },
                { href: "/github", label: "GitHub" },
              ]}
            />
          ) : (
            <PostList posts={posts} />
          )}
        </div>
      </ContentRegion>
    </ContentPageShell>
  );
}
