import { ArrowUpRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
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

const groups = {
  Product: [
    ["Docs", SITE_DOCS_URL],
    ["Agents", AGENTS_PATH],
    ["Pricing", "/#pricing"],
    ["Changelog", CHANGELOG_PATH],
    ["Blog", BLOG_PATH],
    ["Enterprise", ENTERPRISE_URL],
  ],
  Community: [
    ["GitHub", SITE_GITHUB_URL],
    ["Discord", SITE_DISCORD_URL],
    ["X", SITE_X_URL],
    ["Support", "mailto:support@withrelic.com"],
    ["For LLMs", "/llms"],
  ],
  Legal: [
    ["Privacy", "/privacy-policy"],
    ["Terms", "/terms-of-service"],
    ["DPA", "/dpa"],
    ["CCPA", "/privacy-policy#ccpa"],
    ["GDPR", "/privacy-policy#gdpr"],
  ],
} as const;

export function Footer() {
  return (
    <footer className="relative mt-auto pb-[env(safe-area-inset-bottom)]">
      <div className="site-container grid grid-cols-3 gap-y-8 py-10 text-sm text-foreground/65 sm:grid-cols-[2fr_1fr_1fr_1fr] sm:py-12">
        <div className="col-span-3 flex flex-wrap items-center justify-between gap-4 sm:col-span-1 sm:flex-col sm:items-start sm:justify-start">
          <Link
            href="/"
            aria-label="Relic home"
            className={`inline-flex min-h-11 items-center ${focusRing}`}
          >
            <Image
              src="/relic-logo-wordmark-dark.svg"
              alt="Relic"
              width={55}
              height={22}
              className="dark:invert"
            />
          </Link>
          <span className="text-[13px]">
            © {new Date().getFullYear()} Relic by{" "}
            <a
              href={SITE_AUTHOR_URL}
              className={`inline-flex min-h-11 items-center hover:text-foreground ${focusRing}`}
            >
              {SITE_AUTHOR}
            </a>
          </span>
          <a
            href={SITE_STATUS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1 transition-colors hover:text-foreground ${focusRing}`}
          >
            System status <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </a>
        </div>
        {Object.entries(groups).map(([title, links]) => (
          <nav key={title} aria-label={title} className="flex flex-col items-start gap-2.5">
            <h2 className="mb-1 font-medium text-foreground">{title}</h2>
            {links.map(([label, href]) => (
              <Link
                key={href}
                href={href}
                target={href.startsWith("https:") ? "_blank" : undefined}
                rel={href.startsWith("https:") ? "noopener noreferrer" : undefined}
                className={`inline-flex min-h-11 min-w-11 items-center transition-colors hover:text-foreground ${focusRing}`}
              >
                {label}
              </Link>
            ))}
          </nav>
        ))}
      </div>
    </footer>
  );
}
