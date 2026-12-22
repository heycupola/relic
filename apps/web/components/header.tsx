"use client";

import { ArrowUpRight, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth";
import { getCookieValue, SESSION_HINT_COOKIE } from "@/lib/cookies";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import {
  BLOG_PATH,
  CHANGELOG_PATH,
  ENTERPRISE_URL,
  SITE_DOCS_URL,
  SITE_GITHUB_URL,
} from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { LanguageSwitcher } from "./language-switcher";
import { LogoContextMenu } from "./logo-context-menu";
import { ViewControls } from "./view-controls";

interface HeaderProps {
  showLogout?: boolean;
}

const publicNavLinks = [
  { href: SITE_DOCS_URL, label: "common.docs", external: true },
  { href: "/#pricing", label: "common.pricing", external: false },
  { href: CHANGELOG_PATH, label: "common.changelog", external: false },
  { href: BLOG_PATH, label: "common.blog", external: false },
  { href: ENTERPRISE_URL, label: "common.enterprise", external: true },
] as const;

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
      className={`hidden min-h-11 min-w-11 items-center gap-2 font-mono text-sm text-foreground/75 transition-colors hover:text-foreground md:flex ${focusRing}`}
    >
      <Image src="/github-logo-dark.svg" alt="" width={18} height={18} className="dark:invert" />
      {stars !== null && (stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : stars)}
    </a>
  );
}

export function Header({ showLogout = false }: HeaderProps) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const isCurrent = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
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

  const handleLogout = () => {
    trackWebEvent("web_logout");
    authClient
      .signOut()
      .catch((error: unknown) => {
        console.error("Sign out failed:", error);
      })
      .finally(() => router.push("/"));
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
    });
  };

  const links = publicNavLinks.map(({ href, label, external }) => (
    <Link
      key={href}
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      aria-current={isCurrent(href) ? "page" : undefined}
      onClick={() => setMobileMenuOpen(false)}
      className={navLink}
    >
      {t(label)}
      {external && <ArrowUpRight className="size-3.5" aria-hidden="true" />}
    </Link>
  ));

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background pt-[env(safe-area-inset-top)] text-sm">
      <div className="site-container flex h-16 items-center md:h-[4.5rem]">
        <Link
          href="/"
          aria-label={t("common.home")}
          className={`inline-flex min-h-11 shrink-0 items-center py-2 ${focusRing}`}
          onContextMenu={handleContextMenu}
          onClick={() => setMobileMenuOpen(false)}
        >
          <Image
            src="/relic-logo-wordmark-dark.svg"
            alt="Relic"
            width={70}
            height={28}
            className="h-6 w-auto sm:h-7 dark:invert"
            priority
          />
        </Link>
        {showLogout ? (
          <div className="ms-auto flex items-center gap-3 sm:gap-6">
            <a href={SITE_DOCS_URL} target="_blank" rel="noopener noreferrer" className={navLink}>
              {t("common.docs")} <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
            <button type="button" onClick={handleLogout} className={navLink}>
              {t("common.logout")}
            </button>
            <LanguageSwitcher compact />
            <ViewControls themeOnly />
          </div>
        ) : (
          <>
            <nav
              aria-label={t("common.primary")}
              className="ms-8 hidden items-center gap-6 md:flex lg:ms-12 lg:gap-8"
            >
              {links}
            </nav>
            <div className="ms-auto flex min-w-0 items-center gap-1.5 sm:gap-3 lg:gap-6">
              <GitHubLink />
              <Link
                href={showDashboardLink ? "/dashboard" : "/login"}
                className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-1 font-medium transition-colors hover:text-foreground/65 ${focusRing}`}
              >
                {showDashboardLink ? t("common.dashboard") : t("common.login")}
              </Link>
              <LanguageSwitcher compact />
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
          </>
        )}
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
