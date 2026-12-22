import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { BlogPost } from "@/lib/content";
import { type MessageKey, Trans } from "@/lib/i18n";
import { ContentDate } from "./content-hero";

const categoryLabels = new Map<string, MessageKey>([
  ["Notes", "editorial.categoryNotes"],
  ["Engineering", "editorial.categoryEngineering"],
  ["Journal", "editorial.categoryJournal"],
]);

export function PostCategory({ category }: { category: string }) {
  const id = categoryLabels.get(category);
  return id ? (
    <Trans id={id} />
  ) : (
    <bdi lang="en-US" dir="ltr">
      {category}
    </bdi>
  );
}

function PostListItem({ post }: { post: BlogPost }) {
  return (
    <li>
      <Link
        href={post.href}
        className="site-rail group transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground"
      >
        <div className="site-cell flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-8 font-mono text-xs text-foreground/65 lg:flex-col lg:items-start lg:py-11">
          <span className="text-ink">
            <PostCategory category={post.category} />
          </span>
          <ContentDate dateTime={post.isoDate} />
        </div>

        <article className="site-cell relative pt-3 pb-8 lg:py-10">
          <h2
            lang="en-US"
            dir="ltr"
            className="max-w-2xl pe-8 text-2xl leading-tight font-medium tracking-[-0.035em] text-balance sm:text-3xl"
          >
            {post.title}
          </h2>
          <p
            lang="en-US"
            dir="ltr"
            className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-pretty text-foreground/65 sm:text-base"
          >
            {post.description}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2 text-sm text-foreground/65">
            <bdi lang="en-US" dir="ltr" className="text-foreground">
              {post.author}
            </bdi>
            <span aria-hidden="true">·</span>
            <span>
              <Trans id="editorial.readingTime" values={{ minutes: post.readingTimeMinutes }} />
            </span>
          </div>
          <ArrowUpRight
            aria-hidden="true"
            className="absolute end-5 top-4 size-5 text-foreground/55 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink sm:end-8 lg:top-11 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
          />
        </article>
      </Link>
    </li>
  );
}

export function PostList({ posts }: { posts: BlogPost[] }) {
  return (
    <ol className="divide-y divide-border">
      {[...posts]
        .sort((a, b) => Number(b.featured) - Number(a.featured))
        .map((post) => (
          <PostListItem key={post.slug} post={post} />
        ))}
    </ol>
  );
}
