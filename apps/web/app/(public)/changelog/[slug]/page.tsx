import { notFound } from "next/navigation";
import { ArticleLayout } from "@/components/article-layout";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import {
  getAdjacentChangelogEntries,
  getChangelogEntries,
  getChangelogEntryBySlug,
} from "@/lib/content";
import { entrySchema, getEntryMetadata } from "@/lib/content-seo";
import { renderMdx } from "@/lib/mdx";

export const dynamic = "force-static";
export const dynamicParams = false;

interface ChangelogEntryPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateStaticParams() {
  const entries = await getChangelogEntries();
  return entries.map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({ params }: ChangelogEntryPageProps) {
  const { slug } = await params;
  const entry = await getChangelogEntryBySlug(slug);
  if (!entry) notFound();
  return getEntryMetadata(entry);
}

export default async function ChangelogEntryPage({ params }: ChangelogEntryPageProps) {
  const { slug } = await params;
  const entry = await getChangelogEntryBySlug(slug);
  if (!entry) notFound();

  const [{ content }, adjacent] = await Promise.all([
    renderMdx(entry.body, { variant: "changelog" }),
    getAdjacentChangelogEntries(slug),
  ]);

  return (
    <ContentPageShell>
      <JsonLd data={entrySchema(entry)} />
      <ArticleLayout entry={entry} previous={adjacent.previous} next={adjacent.next}>
        {content}
      </ArticleLayout>
    </ContentPageShell>
  );
}
