"use client";

import { cn } from "@repo/ui/lib/utils";
import Link from "next/link";
import { Trans, useI18n } from "@/lib/i18n";
import {
  CONTACT_PATH,
  SITE_AUTHOR,
  SITE_AUTHOR_URL,
  SITE_DOCS_URL,
  SITE_RELEASES_URL,
  SITE_STATUS_URL,
} from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { LanguageSwitcher } from "./language-switcher";
import { LocaleLink } from "./locale-link";

const footerLink = `inline-flex min-h-11 items-center py-1 transition-colors hover:text-foreground ${focusRing}`;

export function MinifiedFooter({ className }: { className?: string }) {
  const { t } = useI18n();
  const externalLinks = [
    { href: SITE_DOCS_URL, label: t("common.docs") },
    { href: SITE_RELEASES_URL, label: t("common.binaries") },
    { href: SITE_STATUS_URL, label: t("common.status") },
  ];

  return (
    <footer className="relative border-t border-border pb-[env(safe-area-inset-bottom)]">
      <div
        className={cn(
          "site-container flex flex-col gap-y-0 py-4 text-[13px] text-foreground/65 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:py-6",
          className,
        )}
      >
        <p>
          <Trans
            id="common.attribution"
            values={{
              year: new Date().getFullYear(),
              author: (
                <a
                  href={SITE_AUTHOR_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={footerLink}
                >
                  {SITE_AUTHOR}
                </a>
              ),
            }}
          />
        </p>
        <nav
          aria-label={t("common.footer")}
          className="flex flex-wrap gap-x-4 gap-y-0 sm:gap-x-5 sm:gap-y-1"
        >
          {externalLinks.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={footerLink}
            >
              {label}
            </a>
          ))}
          <LocaleLink href={CONTACT_PATH} className={footerLink}>
            {t("contact.title")}
          </LocaleLink>
          <Link href="/privacy-policy" className={footerLink}>
            {t("common.privacy")}
          </Link>
          <Link href="/terms-of-service" className={footerLink}>
            {t("common.terms")}
          </Link>
          <LanguageSwitcher />
        </nav>
      </div>
    </footer>
  );
}
