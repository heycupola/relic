import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArticleLayout } from "@/components/article-layout";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { getAdjacentBlogPosts, getBlogPostBySlug, getBlogPosts } from "@/lib/content";
import { entrySchema, getEntryMetadata } from "@/lib/content-seo";
import { renderMdx } from "@/lib/mdx";

export const dynamic = "force-static";
export const dynamicParams = false;

interface BlogPostPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateStaticParams() {
  const posts = await getBlogPosts();
  return posts.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: BlogPostPageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);

  if (!post) notFound();

  return getEntryMetadata(post);
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);

  if (!post) {
    notFound();
  }

  const [{ content, headings }, adjacent] = await Promise.all([
    renderMdx(post.body),
    getAdjacentBlogPosts(post.slug),
  ]);

  return (
    <ContentPageShell>
      <JsonLd data={entrySchema(post)} />
      <ArticleLayout
        entry={post}
        headings={headings}
        previous={adjacent.previous}
        next={adjacent.next}
      >
        {content}
      </ArticleLayout>
    </ContentPageShell>
  );
}
