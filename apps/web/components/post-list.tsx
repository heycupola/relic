import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { BlogPost } from "@/lib/content";

function PostListItem({ post }: { post: BlogPost }) {
  return (
    <li>
      <Link
        href={post.href}
        className="group grid grid-cols-1 gap-3 py-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground sm:grid-cols-[148px_minmax(0,1fr)_auto] sm:gap-8 sm:py-8"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-foreground/65 sm:flex-col sm:items-start sm:gap-1.5 sm:pt-1">
          <time dateTime={post.isoDate}>{post.formattedDate}</time>
          <span aria-hidden="true" className="sm:hidden">
            ·
          </span>
          <span>{post.category}</span>
          {post.featured && (
            <span className="bg-electric-ink/10 px-1.5 py-0.5 text-ink sm:mt-1">Featured</span>
          )}
        </div>

        <div className="min-w-0">
          <h2 className="text-lg font-medium tracking-tight text-balance text-foreground decoration-foreground/30 underline-offset-4 group-hover:underline sm:text-xl">
            {post.title}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-foreground/60 text-pretty sm:text-base">
            {post.description}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs text-foreground/60">
            <span>{post.readingTimeText}</span>
            {post.tags.slice(0, 4).map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </div>
        </div>

        <ArrowRight
          aria-hidden="true"
          className="hidden h-5 w-5 self-center text-muted-foreground transition-[color,transform] group-hover:translate-x-1 group-hover:text-foreground sm:block"
        />
      </Link>
    </li>
  );
}

export function PostList({ posts }: { posts: BlogPost[] }) {
  return (
    <ol className="divide-y divide-border">
      {posts.map((post) => (
        <PostListItem key={post.slug} post={post} />
      ))}
    </ol>
  );
}
