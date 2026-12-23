"use client";

import { cn } from "@repo/ui/lib/utils";
import Link from "next/link";
import type React from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import { ContentArt, type ContentArtwork } from "./hero-art/content-art";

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
  artwork: ContentArtwork;
  ariaLabelId?: MessageKey;
  /** The main button, shown before the links. */
  action?: React.ReactNode;
  links?: ContentHeroLink[];
  children?: React.ReactNode;
}

export function ContentHero({
  title,
  description,
  artwork,
  ariaLabelId = "editorial.resources",
  action,
  links = [],
  children,
}: ContentHeroProps) {
  const hasActions = Boolean(action) || links.length > 0;
  return (
    <section aria-labelledby="content-hero-title" className="border-b border-border">
      <div className="site-container site-enter">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-4 py-8 sm:gap-x-10 sm:py-11 lg:pe-12">
          <h1 id="content-hero-title" className="site-title wrap-anywhere sm:self-end">
            {title}
          </h1>
          <ContentArt
            priority
            artwork={artwork}
            className={cn(
              "col-start-2 row-start-1 w-16 min-[390px]:w-20 sm:w-40 lg:w-52",
              hasActions ? "sm:row-span-3" : "sm:row-span-2",
            )}
          />
          <p className="col-span-2 max-w-lg text-base leading-relaxed text-pretty text-foreground/65 sm:col-span-1 sm:self-start sm:text-lg">
            {description}
          </p>
          {hasActions && (
            <ContentRegion
              as="nav"
              ariaLabelId={ariaLabelId}
              className="col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 self-start sm:col-span-1"
            >
              {action}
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
        {children}
      </div>
    </section>
  );
}
