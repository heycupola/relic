import { ArrowUpRight, FileCode2 } from "lucide-react";
import type { Metadata } from "next";
import { ContentPageShell } from "@/components/content-page-shell";
import { TableOfContents } from "@/components/table-of-contents";
import { Trans } from "@/lib/i18n";
import { INDEX_MARKDOWN } from "@/lib/site-markdown";
import { slugify } from "@/lib/slug";
import { focusRing } from "@/lib/styles";
import { CopyMarkdown } from "./copy-markdown";

export const metadata: Metadata = {
  title: { absolute: "index.md — Relic for LLMs" },
  description:
    "Copy Relic’s installation instructions, CLI commands, and MCP setup in Markdown for coding assistants.",
  alternates: { canonical: "/", types: { "text/markdown": "/index.md" } },
  robots: { index: false, follow: true },
};

// Highlight the generated source without removing delimiters or changing the copyable text.
const tokens = INDEX_MARKDOWN.split(
  /(^#+ .+$|^```.*$|`[^`\n]+`|\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/gm,
);

const headings = tokens
  .filter((token) => token.startsWith("## "))
  .map((token) => ({
    text: token.slice(3),
    id: slugify(token),
    level: 2 as const,
  }));

export default function MarkdownPage() {
  return (
    <ContentPageShell>
      <article className="site-enter border-b border-border">
        <header className="border-b border-border">
          <div className="site-container flex flex-wrap items-center justify-between gap-5 py-8 sm:py-12">
            <div>
              <h1 className="flex items-center gap-2.5 font-mono text-2xl font-medium tracking-tight">
                <FileCode2 aria-hidden="true" className="size-6 text-ink" />{" "}
                <bdi dir="ltr">index.md</bdi>
              </h1>
              <p className="mt-2 text-sm text-foreground/65 sm:text-base">
                <Trans id="editorial.markdownDescription" />
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <a
                href="/index.md"
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex min-h-11 items-center gap-1 text-foreground/70 hover:text-foreground ${focusRing}`}
              >
                <Trans id="editorial.viewRaw" />{" "}
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
              <CopyMarkdown text={INDEX_MARKDOWN} />
            </div>
          </div>
        </header>
        <div className="site-frame site-rail">
          <div className="site-cell lg:py-12">
            <TableOfContents headings={headings} />
          </div>
          <pre
            lang="en-US"
            dir="ltr"
            className="site-cell py-8 font-mono text-[13px] leading-[1.85] whitespace-pre-wrap text-foreground/75 [overflow-wrap:anywhere] sm:text-sm sm:leading-[1.85] lg:py-12"
          >
            {tokens.map((token, index) => {
              if (index % 2 === 0) return token;
              if (token.startsWith("#")) {
                return (
                  <span
                    key={index}
                    id={token.startsWith("## ") ? slugify(token) : undefined}
                    className="scroll-mt-24 font-semibold text-foreground target:text-ink"
                  >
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
        </div>
      </article>
    </ContentPageShell>
  );
}
