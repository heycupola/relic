"use client";

import { ArrowUpRight } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  AGENTS_PATH,
  BLOG_PATH,
  CHANGELOG_PATH,
  DOWNLOAD_PATH,
  ENTERPRISE_PATH,
  SITE_AUTHOR,
  SITE_AUTHOR_URL,
  SITE_DISCORD_URL,
  SITE_DOCS_URL,
  SITE_GITHUB_URL,
  SITE_STATUS_URL,
  SITE_X_URL,
} from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { FooterWordmark } from "./footer-wordmark";
import { LanguageSwitcher } from "./language-switcher";
import { LocaleLink } from "./locale-link";

const groups: {
  title: MessageKey;
  links: { label: MessageKey | string; href: string; translate?: boolean }[];
}[] = [
  {
    title: "common.product",
    links: [
      { label: "download.nav", href: DOWNLOAD_PATH, translate: true },
      { label: "common.docs", href: SITE_DOCS_URL, translate: true },
      { label: "common.agents", href: AGENTS_PATH, translate: true },
      { label: "common.pricing", href: "/#pricing", translate: true },
      { label: "common.changelog", href: CHANGELOG_PATH, translate: true },
      { label: "common.blog", href: BLOG_PATH, translate: true },
      { label: "common.enterprise", href: ENTERPRISE_PATH, translate: true },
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
    <footer className="relative mt-auto text-sm text-foreground/65">
      <div className="site-container grid gap-y-8 pt-10 sm:gap-y-10 sm:pt-16 lg:grid-cols-[1fr_2fr] lg:gap-x-10">
        <div>
          <p className="site-heading text-balance text-foreground">
            {t("home.headline")} <br />
            <span className="text-foreground/55">{t("home.subhead")}</span>
          </p>
          <p className="mt-4">{t("common.encryptedOpenSource")}</p>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-y-8">
          {groups.map((group) => (
            <nav
              key={group.title}
              aria-label={t(group.title)}
              className="flex flex-col items-start"
            >
              <h2 className="mb-1 font-medium text-foreground sm:mb-2">{t(group.title)}</h2>
              {group.links.map(({ label, href, translate }) => (
                <LocaleLink
                  key={href}
                  href={href}
                  target={href.startsWith("https:") ? "_blank" : undefined}
                  rel={href.startsWith("https:") ? "noopener noreferrer" : undefined}
                  className={`inline-flex min-h-11 max-w-full min-w-11 items-center hyphens-auto wrap-anywhere transition-colors hover:text-foreground pointer-fine:min-h-8 ${focusRing}`}
                >
                  {translate ? t(label as MessageKey) : label}
                </LocaleLink>
              ))}
            </nav>
          ))}
        </div>
      </div>
      <div className="site-container mt-10 sm:mt-20">
        <LocaleLink href="/" aria-label={t("common.home")} className={`block ${focusRing}`}>
          <FooterWordmark />
        </LocaleLink>
      </div>
      <div className="border-t border-border">
        <div className="site-container flex flex-wrap items-center justify-between gap-x-6 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-[13px]">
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
    </footer>
  );
}
