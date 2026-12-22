import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { BlogPost } from "@/lib/content";
import { type MessageKey, Trans } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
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
        className={`group grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 py-8 sm:gap-x-8 sm:py-10 md:grid-cols-[10rem_minmax(0,1fr)_auto] ${focusRing}`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs text-foreground/65 md:flex-col md:items-start md:pt-1.5">
          <span className="text-ink">
            <PostCategory category={post.category} />
          </span>
          <ContentDate dateTime={post.isoDate} />
        </div>

        <article className="col-span-2 min-w-0 md:col-span-1">
          <h2
            lang="en-US"
            dir="ltr"
            className="max-w-xl text-xl font-[550] tracking-[-0.03em] text-balance transition-colors group-hover:text-ink sm:text-2xl"
          >
            {post.title}
          </h2>
          <p
            lang="en-US"
            dir="ltr"
            className="mt-3 max-w-xl text-[0.9375rem] leading-relaxed text-pretty text-foreground/65 sm:text-base"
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
        </article>

        <ArrowUpRight
          aria-hidden="true"
          className="col-start-2 row-start-1 size-5 text-foreground/55 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink md:col-start-3 md:mt-1 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
        />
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
