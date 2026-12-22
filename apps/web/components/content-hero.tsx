"use client";

import Link from "next/link";
import type React from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import { ContentArt } from "./hero-art/content-art";

interface ContentRegionProps {
  as: "section" | "nav" | "ul";
  ariaLabelId: MessageKey;
  className: string;
  children: React.ReactNode;
}

export function ContentRegion({ as: Tag, ariaLabelId, className, children }: ContentRegionProps) {
  const { t } = useI18n();
  return (
    <Tag aria-label={t(ariaLabelId)} className={className}>
      {children}
    </Tag>
  );
}

export function contentDateFormatter(locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });
}

export function ContentDate({ dateTime }: { dateTime: string }) {
  const { locale } = useI18n();
  return <time dateTime={dateTime}>{contentDateFormatter(locale).format(new Date(dateTime))}</time>;
}

export interface ContentHeroLink {
  href: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  external?: boolean;
}

interface ContentHeroProps {
  title: React.ReactNode;
  description: React.ReactNode;
  artwork: "book" | "layers" | "keycap";
  ariaLabelId?: MessageKey;
  links?: ContentHeroLink[];
  children?: React.ReactNode;
}

export function ContentHero({
  title,
  description,
  artwork,
  ariaLabelId = "editorial.resources",
  links = [],
  children,
}: ContentHeroProps) {
  return (
    <section aria-labelledby="content-hero-title" className="border-b border-border">
      <div className="site-frame site-enter grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="site-cell col-start-1 row-start-1 flex flex-col justify-end pt-12 pb-5 sm:pt-20 md:pb-6">
          <h1 id="content-hero-title" className="site-title wrap-anywhere">
            {title}
          </h1>
        </div>
        <div className="col-start-2 row-start-1 grid place-items-center pe-5 pt-8 sm:pe-8 md:row-span-2 md:border-s md:border-border md:py-8 md:ps-8">
          <ContentArt artwork={artwork} />
        </div>
        <div className="site-cell col-span-2 pb-6 sm:pb-9 md:col-span-1">
          <p className="max-w-xl text-base leading-relaxed text-pretty text-foreground/65 sm:text-lg">
            {description}
          </p>
          {links.length > 0 && (
            <ContentRegion
              as="nav"
              ariaLabelId={ariaLabelId}
              className="mt-4 flex flex-wrap gap-x-6"
            >
              {links.map(({ href, label, external, icon }) => {
                const Tag = external || href.endsWith(".xml") || href.endsWith(".md") ? "a" : Link;
                return (
                  <Tag
                    key={href}
                    href={href}
                    target={external ? "_blank" : undefined}
                    rel={external ? "noopener noreferrer" : undefined}
                    className={`inline-flex min-h-11 items-center gap-2 text-sm font-medium transition-colors hover:text-ink [&>svg]:text-ink ${focusRing}`}
                  >
                    {icon}
                    {label}
                  </Tag>
                );
              })}
            </ContentRegion>
          )}
        </div>
        {children && <div className="site-cell col-span-2">{children}</div>}
      </div>
    </section>
  );
}
