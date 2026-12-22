"use client";

import Link from "next/link";
import type React from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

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
  ariaLabelId?: MessageKey;
  links?: ContentHeroLink[];
  children?: React.ReactNode;
}

export function ContentHero({
  title,
  description,
  ariaLabelId = "editorial.resources",
  links = [],
  children,
}: ContentHeroProps) {
  return (
    <section
      aria-labelledby="content-hero-title"
      className="site-container site-enter pt-16 pb-12 sm:pt-28 sm:pb-16"
    >
      <h1 id="content-hero-title" className="site-title wrap-anywhere">
        {title}
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-pretty text-foreground/65 sm:mt-7 sm:text-xl sm:leading-relaxed">
        {description}
      </p>
      {links.length > 0 && (
        <ContentRegion as="nav" ariaLabelId={ariaLabelId} className="mt-5 flex flex-wrap gap-x-7">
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
      {children}
    </section>
  );
}
