import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ContentEntry } from "@/lib/content";
import { Trans } from "@/lib/i18n";
import type { MdxHeading } from "@/lib/mdx";
import { BLOG_PATH, CHANGELOG_PATH, getAbsoluteUrl } from "@/lib/site";
import { focusRing, rowActionButton } from "@/lib/styles";
import { ContentCta } from "./content-cta";
import { ContentDate, ContentRegion } from "./content-hero";
import { CopyCommand } from "./copy-command";
import { CopyLinkButton } from "./copy-link-button";
import { PostCategory } from "./post-list";
import { TableOfContents } from "./table-of-contents";

interface ArticleLayoutProps {
  entry: ContentEntry;
  headings?: MdxHeading[];
  previous?: ContentEntry;
  next?: ContentEntry;
  children: ReactNode;
}

function AdjacentLink({ entry, newer }: { entry: ContentEntry; newer?: boolean }) {
  const blog = entry.collection === "blog";
  const Arrow = newer ? ArrowRight : ArrowLeft;
  const label = blog
    ? newer
      ? "editorial.newerPost"
      : "editorial.olderPost"
    : newer
      ? "editorial.newerRelease"
      : "editorial.olderRelease";

  return (
    <Link
      href={entry.href}
      className={`panel group flex min-w-0 flex-col gap-3 p-6 transition-colors hover:bg-muted ${focusRing} ${newer ? "items-end text-end sm:col-start-2" : "items-start"}`}
    >
      <span
        className={`inline-flex items-center gap-2 text-sm text-foreground/65 ${newer ? "flex-row-reverse" : ""}`}
      >
        <Arrow aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
        <Trans id={label} />
      </span>
      <span
        className={
          "font-display text-xl leading-snug tracking-[-0.025em] text-balance [font-weight:480]"
        }
      >
        <bdi lang="en-US" dir="ltr">
          {blog ? entry.title : entry.version}
        </bdi>
      </span>
    </Link>
  );
}

export function ArticleLayout({ entry, headings, previous, next, children }: ArticleLayoutProps) {
  const url = getAbsoluteUrl(entry.href);
  const blog = entry.collection === "blog";
  const title = blog ? entry.title : `Relic ${entry.version}`;

  return (
    <>
      <article>
        <header>
          <div className="site-container site-enter pt-6 pb-10 sm:pt-10 sm:pb-16">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link
                href={blog ? BLOG_PATH : CHANGELOG_PATH}
                className={`group inline-flex min-h-11 items-center gap-2 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
              >
                <ArrowLeft
                  className="size-4 transition-transform group-hover:-translate-x-0.5 rtl:rotate-180 rtl:group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
                <Trans id={blog ? "editorial.allPosts" : "editorial.allReleases"} />
              </Link>
              <CopyLinkButton url={url} />
            </div>
            <p className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground/65 sm:mt-14">
              <span className="text-ink">
                {blog ? (
                  <PostCategory category={entry.category} />
                ) : (
                  <Trans
                    id={entry.deprecated ? "editorial.deprecatedRelease" : "editorial.releaseNotes"}
                  />
                )}
              </span>
              <ContentDate dateTime={entry.isoDate} />
              {blog && (
                <span>
                  <Trans
                    id="editorial.readingTime"
                    values={{ minutes: entry.readingTimeMinutes }}
                  />
                </span>
              )}
            </p>
            <h1
              lang="en-US"
              dir="ltr"
              className={`mt-4 max-w-[56rem] ${blog ? "font-display text-[clamp(2.125rem,7vw,4rem)] leading-[1.06] tracking-[-0.035em] text-balance [font-weight:480]" : "site-title"}`}
            >
              {title}
            </h1>
            {blog && (
              <>
                <p
                  lang="en-US"
                  dir="ltr"
                  className="mt-6 max-w-2xl text-lg leading-relaxed text-pretty text-foreground/65 sm:text-xl sm:leading-relaxed"
                >
                  {entry.description}
                </p>
                <p className="mt-5 text-sm text-foreground/65">
                  <Trans
                    id="editorial.byAuthor"
                    values={{
                      author: (
                        <bdi lang="en-US" dir="ltr" className="font-medium text-foreground">
                          {entry.author}
                        </bdi>
                      ),
                    }}
                  />
                </p>
              </>
            )}
          </div>
        </header>

        <div className="site-split">
          <div>
            {blog && headings && <TableOfContents headings={headings} />}
            {!blog && (
              <aside className="space-y-4 pb-9 lg:sticky lg:top-28 lg:pb-0">
                <div className="space-y-3">
                  <h2 className="text-sm font-medium">
                    <Trans id="editorial.updateToLatest" />
                  </h2>
                  <CopyCommand command="relic upgrade" compact />
                </div>
                {entry.releaseUrl && (
                  <a
                    href={entry.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 hover:text-foreground ${focusRing}`}
                  >
                    <Trans id="editorial.viewOnGithub" />{" "}
                    <ArrowUpRight aria-hidden="true" className="size-4" />
                  </a>
                )}
              </aside>
            )}
          </div>
          <div className="max-lg:pt-8">
            <div className="max-w-[46rem]">
              {!blog && entry.deprecated && (
                <p className="mb-8 rounded-xl bg-electric-ink/8 px-4 py-3.5 text-sm leading-relaxed">
                  <Trans
                    id="editorial.unsupportedRelease"
                    values={{
                      latestRelease: (
                        <Link
                          href={CHANGELOG_PATH}
                          className="font-medium underline underline-offset-4"
                        >
                          <Trans id="editorial.latestRelease" />
                        </Link>
                      ),
                    }}
                  />
                </p>
              )}
              <div id="article-body" lang="en-US" dir="ltr" className="content-prose">
                {children}
              </div>
              {blog && (
                <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
                  <ContentRegion
                    as="ul"
                    ariaLabelId="editorial.tags"
                    className="flex flex-wrap gap-x-3 gap-y-2 font-mono text-xs text-foreground/65"
                  >
                    {entry.tags.map((tag) => (
                      <li key={tag} lang="en-US" dir="ltr">
                        #{tag}
                      </li>
                    ))}
                  </ContentRegion>
                  <a
                    href={`https://x.com/intent/post?${new URLSearchParams({ text: title, url })}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={rowActionButton}
                  >
                    <Trans id="editorial.shareOnX" />{" "}
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      </article>
      {(previous || next) && (
        <ContentRegion
          as="nav"
          ariaLabelId={blog ? "editorial.morePosts" : "editorial.moreReleases"}
          className="site-container pt-16 lg:pt-24"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {previous && <AdjacentLink entry={previous} />}
            {next && <AdjacentLink entry={next} newer />}
          </div>
        </ContentRegion>
      )}
      <ContentCta titleId="editorial.getStarted" descriptionId="editorial.getStartedDescription" />
    </>
  );
}
