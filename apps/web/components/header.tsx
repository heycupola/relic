"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth";
import { getCookieValue, SESSION_HINT_COOKIE } from "@/lib/cookies";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { splitLocalePath } from "@/lib/i18n/locales";
import {
  BLOG_PATH,
  CHANGELOG_PATH,
  DOWNLOAD_PATH,
  ENTERPRISE_PATH,
  SITE_DOCS_URL,
  SITE_GITHUB_URL,
} from "@/lib/site";
import { focusRing, primaryButton } from "@/lib/styles";
import { LocaleLink } from "./locale-link";
import { LogoContextMenu } from "./logo-context-menu";
import { Logo } from "./logo";
import { ViewControls } from "./view-controls";

// `className` leaves out links that the bar has no room for. The footer has them all.
const publicNavLinks: {
  href: string;
  label: MessageKey;
  external: boolean;
  className?: string;
}[] = [
  // On a wide screen the download is the button at the end of the bar.
  { href: DOWNLOAD_PATH, label: "download.nav", external: false, className: "lg:hidden" },
  { href: SITE_DOCS_URL, label: "common.docs", external: true },
  { href: "/#pricing", label: "common.pricing", external: false },
  {
    href: CHANGELOG_PATH,
    label: "common.changelog",
    external: false,
    className: "md:max-lg:hidden",
  },
  { href: BLOG_PATH, label: "common.blog", external: false, className: "md:hidden" },
  { href: ENTERPRISE_PATH, label: "common.enterprise", external: false },
];

const navLink = `inline-flex min-h-11 items-center gap-1 py-2 text-foreground/65 transition-colors hover:text-foreground aria-[current=page]:text-ink ${focusRing}`;

function GitHubLink() {
  const { t, locale } = useI18n();
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/github-stars")
      .then((res) => res.json())
      .then((data) => setStars(data.stars))
      .catch(() => {
        // The repository link works even when GitHub is unavailable.
      });
  }, []);

  return (
    <a
      href={SITE_GITHUB_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={t("common.githubStar")}
      aria-label={
        stars === null
          ? t("common.github")
          : t("common.githubCount", { count: stars.toLocaleString(locale) })
      }
      className={`hidden min-h-11 min-w-11 items-center gap-2 font-mono text-sm text-foreground/75 transition-colors hover:text-foreground lg:flex ${focusRing}`}
    >
      <Image src="/github-logo-dark.svg" alt="" width={18} height={18} className="dark:invert" />
      {stars !== null && (stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : stars)}
    </a>
  );
}

export function Header() {
  const { t } = useI18n();
  const pathname = usePathname();
  // A page is the same page at the address of each language: /de/download is the download page.
  const page = splitLocalePath(pathname).path;
  const isCurrent = (href: string) => page === href || page.startsWith(`${href}/`);
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const [hasSessionHint, setHasSessionHint] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    setHasSessionHint(getCookieValue(SESSION_HINT_COOKIE) === "1");
  }, []);

  const showDashboardLink = sessionPending ? hasSessionHint : Boolean(session?.user);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileMenuOpen]);

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
    });
  };

  const links = publicNavLinks.map(({ href, label, external, className }) => (
    <LocaleLink
      key={href}
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      aria-current={isCurrent(href) ? "page" : undefined}
      onClick={() => setMobileMenuOpen(false)}
      className={cn(navLink, className)}
    >
      {t(label)}
      {external && <ArrowUpRight className="size-3.5" aria-hidden="true" />}
    </LocaleLink>
  ));

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background pt-[env(safe-area-inset-top)] text-sm">
      <div className="site-container flex h-16 items-center md:h-[4.5rem]">
        <LocaleLink
          href="/"
          aria-label={t("common.home")}
          className={`inline-flex min-h-11 shrink-0 items-center py-2 ${focusRing}`}
          onContextMenu={handleContextMenu}
          onClick={() => setMobileMenuOpen(false)}
        >
          <Logo />
        </LocaleLink>
        <nav
          aria-label={t("common.primary")}
          className="ms-6 hidden items-center gap-4 md:flex lg:ms-8 lg:gap-5"
        >
          {links}
        </nav>
        <div className="ms-auto flex min-w-0 items-center gap-1.5 sm:gap-3 lg:gap-4">
          <GitHubLink />
          <Link
            href={showDashboardLink ? "/dashboard" : "/login"}
            className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-1 font-medium transition-colors hover:text-foreground/65 ${focusRing}`}
          >
            {showDashboardLink ? t("common.dashboard") : t("common.login")}
          </Link>
          {/* The way in stays in sight on every public page, however far the reader has scrolled. */}
          <LocaleLink
            href={DOWNLOAD_PATH}
            aria-current={isCurrent(DOWNLOAD_PATH) ? "page" : undefined}
            className={`hidden h-11 shrink-0 items-center px-4 whitespace-nowrap lg:inline-flex ${primaryButton}`}
          >
            {t("download.nav")}
          </LocaleLink>
          <ViewControls />
          <button
            ref={menuButton}
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className={`-me-2 grid size-11 place-items-center md:hidden ${focusRing}`}
            aria-label={mobileMenuOpen ? t("common.menuClose") : t("common.menuOpen")}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-menu"
          >
            {mobileMenuOpen ? (
              <X className="size-5" aria-hidden="true" />
            ) : (
              <Menu className="size-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      {mobileMenuOpen && (
        <nav
          id="mobile-menu"
          aria-label={t("common.primary")}
          className="site-container site-enter flex max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] flex-col gap-0.5 overflow-y-auto overscroll-contain border-t border-border py-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-base md:hidden"
        >
          {links}
          <a
            href={SITE_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setMobileMenuOpen(false)}
            className={navLink}
          >
            GitHub <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </a>
        </nav>
      )}
      {contextMenu && (
        <LogoContextMenu x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} />
      )}
    </header>
  );
}
