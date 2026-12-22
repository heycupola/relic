import Link from "next/link";
import type { ReactNode } from "react";
import { breadcrumbs, publisher } from "@/lib/content-seo";
import { type MessageKey, Trans } from "@/lib/i18n";
import { getAbsoluteUrl } from "@/lib/site";
import { LEGAL_PAGES, type LegalSlug } from "@/lib/site-copy";
import { slugify } from "@/lib/slug";
import { focusRing } from "@/lib/styles";
import { ContentDate, ContentRegion } from "./content-hero";
import { ContentPageShell } from "./content-page-shell";
import { JsonLd } from "./json-ld";
import { TableOfContents } from "./table-of-contents";

const legalLabels = {
  "privacy-policy": { title: "common.privacyPolicy", label: "common.privacy" },
  "terms-of-service": { title: "common.termsOfService", label: "common.terms" },
  dpa: { title: "common.dpa", label: "editorial.dpaShort" },
} satisfies Record<LegalSlug, { title: MessageKey; label: MessageKey }>;

interface LegalPageProps {
  slug: LegalSlug;
  sections: { id?: string; title: string; content: ReactNode }[];
  children?: ReactNode;
}

export function LegalPage({ slug, sections, children }: LegalPageProps) {
  const { title, updated, description } = LEGAL_PAGES[slug];
  const headings = sections.map(({ id, title }) => ({
    id: id ?? slugify(title.replace(/^\d+\.\s*/, "")),
    text: title,
    level: 2 as const,
  }));
  const path = `/${slug}`;
  const page = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description,
    url: getAbsoluteUrl(path),
    inLanguage: "en-US",
    dateModified: updated,
    publisher,
  };

  return (
    <ContentPageShell>
      <JsonLd data={[page, breadcrumbs({ name: title, path })]} />
      <header className="border-b border-border">
        <div className="site-container site-enter">
          <div className="flex flex-wrap items-baseline justify-between gap-4 pt-12 pb-9 sm:pt-20 sm:pb-12">
            <h1 className="site-title text-balance wrap-anywhere">
              <Trans id={legalLabels[slug].title} />
            </h1>
            <p className="font-mono text-xs text-foreground/65">
              <Trans
                id="editorial.lastUpdated"
                values={{ date: <ContentDate dateTime={updated} /> }}
              />
            </p>
          </div>
          <ContentRegion
            as="nav"
            className="-mb-px flex flex-wrap gap-x-6 sm:gap-x-8"
            ariaLabelId="editorial.legalDocuments"
          >
            {Object.entries(legalLabels).map(([key, document]) => (
              <Link
                key={key}
                href={`/${key}`}
                aria-current={key === slug ? "page" : undefined}
                className={`inline-flex min-h-11 items-center border-b border-transparent py-3.5 text-sm font-medium text-foreground/65 hover:text-foreground aria-[current=page]:border-current aria-[current=page]:text-ink ${focusRing}`}
              >
                <Trans id={document.label} />
              </Link>
            ))}
          </ContentRegion>
        </div>
      </header>
      <div className="border-b border-border">
        <div className="site-frame site-rail">
          <div className="site-cell lg:py-12">
            <TableOfContents headings={headings} />
          </div>
          <article
            lang="en-US"
            dir="ltr"
            className="site-cell legal-prose py-8 lg:py-12 [&>*]:max-w-[46rem]"
          >
            {children}
            {sections.map(({ title, content }, index) => {
              const id = headings[index]!.id;
              return (
                <section key={id} aria-labelledby={id}>
                  <h2 id={id} className="scroll-mt-24">
                    <a href={`#${id}`} className={focusRing}>
                      {title}
                    </a>
                  </h2>
                  {content}
                </section>
              );
            })}
          </article>
        </div>
      </div>
    </ContentPageShell>
  );
}
