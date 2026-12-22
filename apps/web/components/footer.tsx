"use client";

import { ArrowUpRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  AGENTS_PATH,
  BLOG_PATH,
  CHANGELOG_PATH,
  ENTERPRISE_URL,
  SITE_AUTHOR,
  SITE_AUTHOR_URL,
  SITE_DISCORD_URL,
  SITE_DOCS_URL,
  SITE_GITHUB_URL,
  SITE_STATUS_URL,
  SITE_X_URL,
} from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { LanguageSwitcher } from "./language-switcher";

const groups: {
  title: MessageKey;
  links: { label: MessageKey | string; href: string; translate?: boolean }[];
}[] = [
  {
    title: "common.product",
    links: [
      { label: "common.docs", href: SITE_DOCS_URL, translate: true },
      { label: "common.agents", href: AGENTS_PATH, translate: true },
      { label: "common.pricing", href: "/#pricing", translate: true },
      { label: "common.changelog", href: CHANGELOG_PATH, translate: true },
      { label: "common.blog", href: BLOG_PATH, translate: true },
      { label: "common.enterprise", href: ENTERPRISE_URL, translate: true },
    ],
  },
  {
    title: "common.community",
    links: [
      { label: "GitHub", href: SITE_GITHUB_URL },
      { label: "Discord", href: SITE_DISCORD_URL },
      { label: "X", href: SITE_X_URL },
      { label: "common.support", href: "mailto:support@withrelic.com", translate: true },
      { label: "common.llms", href: "/llms", translate: true },
    ],
  },
  {
    title: "common.legal",
    links: [
      { label: "common.privacy", href: "/privacy-policy", translate: true },
      { label: "common.terms", href: "/terms-of-service", translate: true },
      { label: "common.dpa", href: "/dpa", translate: true },
      { label: "CCPA", href: "/privacy-policy#ccpa" },
      { label: "GDPR", href: "/privacy-policy#gdpr" },
    ],
  },
];

export function Footer() {
  const { t } = useI18n();

  return (
    <footer className="relative mt-auto pt-20 text-sm text-muted-foreground lg:pt-28">
      <div className="site-container grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="flex flex-col items-start gap-4">
          <Link href="/" aria-label={t("common.home")} className={`block ${focusRing}`}>
            <Image
              src="/relic-lockup-dark.svg"
              alt=""
              width={126}
              height={36}
              className="h-9 w-auto dark:invert"
            />
          </Link>
          <p>{t("common.encryptedOpenSource")}</p>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
          {groups.map((group) => (
            <nav
              key={group.title}
              aria-label={t(group.title)}
              className="flex flex-col items-start"
            >
              <h2 className="mb-1 font-medium text-foreground sm:mb-2">{t(group.title)}</h2>
              {group.links.map(({ label, href, translate }) => (
                <Link
                  key={href}
                  href={href}
                  target={href.startsWith("https:") ? "_blank" : undefined}
                  rel={href.startsWith("https:") ? "noopener noreferrer" : undefined}
                  className={`inline-flex min-h-11 max-w-full min-w-11 items-center hyphens-auto wrap-anywhere transition-colors hover:text-foreground pointer-fine:min-h-8 ${focusRing}`}
                >
                  {translate ? t(label as MessageKey) : label}
                </Link>
              ))}
            </nav>
          ))}
        </div>
      </div>
      <div className="mt-14 lg:mt-20">
        <div className="site-container">
          <div className="flex flex-wrap items-center justify-between gap-x-6 border-t border-border pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-[13px]">
            <span>
              {
                t("common.attribution", {
                  year: new Date().getFullYear(),
                  author: SITE_AUTHOR,
                }).split(SITE_AUTHOR)[0]
              }
              <a
                href={SITE_AUTHOR_URL}
                className={`inline-flex min-h-11 items-center transition-colors hover:text-foreground ${focusRing}`}
              >
                {SITE_AUTHOR}
              </a>
            </span>
            <div className="flex flex-wrap items-center gap-x-6">
              <LanguageSwitcher />
              <a
                href={SITE_STATUS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex min-h-11 items-center gap-1 transition-colors hover:text-foreground ${focusRing}`}
              >
                {t("common.systemStatus")} <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
