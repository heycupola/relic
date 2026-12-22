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
        className={`group grid gap-x-16 gap-y-4 rounded-lg py-9 lg:grid-cols-[15rem_minmax(0,1fr)] lg:py-12 xl:gap-x-24 ${focusRing}`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground/60 lg:flex-col lg:items-start lg:pt-2">
          <span className="text-ink">
            <PostCategory category={post.category} />
          </span>
          <ContentDate dateTime={post.isoDate} />
        </div>

        <article className="relative">
          <h2
            lang="en-US"
            dir="ltr"
            className="max-w-2xl pe-10 font-display text-[1.75rem] leading-[1.12] tracking-[-0.03em] text-balance transition-colors [font-weight:480] group-hover:text-ink sm:text-4xl"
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
            className="absolute end-0 top-2 size-5 text-foreground/45 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
          />
        </article>
      </Link>
    </li>
  );
}

export function PostList({ posts }: { posts: BlogPost[] }) {
  return (
    <ol className="divide-y divide-border border-t border-border">
      {[...posts]
        .sort((a, b) => Number(b.featured) - Number(a.featured))
        .map((post) => (
          <PostListItem key={post.slug} post={post} />
        ))}
    </ol>
  );
}
