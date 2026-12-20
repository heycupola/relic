import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ContentPageShell } from "@/components/content-page-shell";
import { INDEX_MARKDOWN } from "@/lib/site-markdown";
import { focusRing } from "@/lib/styles";
import { CopyMarkdown } from "./copy-markdown";

export const metadata: Metadata = {
  title: "index.md",
  alternates: { canonical: "/", types: { "text/markdown": "/index.md" } },
  robots: { index: false, follow: true },
};

// Highlight the generated source without removing delimiters or changing the copyable text.
const tokens = INDEX_MARKDOWN.split(
  /(^#+ .+$|^```.*$|`[^`\n]+`|\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/gm,
);

export default function MarkdownPage() {
  return (
    <ContentPageShell>
      <article className="site-container site-enter py-8 sm:py-12">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-x-3 border-b border-border pb-4 font-mono text-xs sm:text-sm">
          <h1 className="inline-flex items-center gap-2">
            <Link href="/" className={`text-foreground/65 hover:text-foreground ${focusRing}`}>
              Home
            </Link>
            <span className="text-foreground/40">/</span>
            <a
              href="/index.md"
              target="_blank"
              rel="noopener noreferrer"
              title="Open raw Markdown"
              className={`inline-flex items-center gap-1 hover:underline ${focusRing}`}
            >
              index.md <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </h1>
          <CopyMarkdown text={INDEX_MARKDOWN} />
        </div>
        <pre className="max-w-[88ch] font-mono text-[13px] leading-[1.8] whitespace-pre-wrap text-foreground/70 [overflow-wrap:anywhere] sm:text-sm sm:leading-[1.8]">
          {tokens.map((token, index) => {
            if (index % 2 === 0) return token;
            if (token.startsWith("#")) {
              return (
                <span key={index} className="font-semibold text-foreground">
                  {token}
                </span>
              );
            }
            if (token.startsWith("[")) {
              const [label, url] = token.slice(1, -1).split("](");
              return (
                <a
                  key={index}
                  href={url}
                  className={`text-foreground/60 transition-colors hover:text-foreground ${focusRing}`}
                >
                  [
                  <span className="text-foreground underline decoration-foreground/30 underline-offset-4">
                    {label}
                  </span>
                  ]({url})
                </a>
              );
            }
            return (
              <span key={index} className="text-ink">
                {token}
              </span>
            );
          })}
        </pre>
      </article>
    </ContentPageShell>
  );
}
