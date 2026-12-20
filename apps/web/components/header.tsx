"use client";

import { ArrowUpRight, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth";
import { getCookieValue, SESSION_HINT_COOKIE } from "@/lib/cookies";
import { trackWebEvent } from "@/lib/posthog";
import {
  BLOG_PATH,
  CHANGELOG_PATH,
  ENTERPRISE_URL,
  SITE_DOCS_URL,
  SITE_GITHUB_URL,
} from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { LogoContextMenu } from "./logo-context-menu";
import { ViewControls } from "./view-controls";

interface HeaderProps {
  showLogout?: boolean;
}

const publicNavLinks = [
  { href: SITE_DOCS_URL, label: "Docs", external: true },
  { href: "/#pricing", label: "Pricing" },
  { href: CHANGELOG_PATH, label: "Changelog" },
  { href: BLOG_PATH, label: "Blog" },
  { href: ENTERPRISE_URL, label: "Enterprise", external: true },
];

const navLink = `inline-flex items-center gap-1 py-2 text-foreground/65 transition-colors hover:text-foreground aria-[current=page]:text-foreground ${focusRing}`;

function GitHubLink() {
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
      title="Star Relic on GitHub"
      aria-label={stars === null ? "Relic on GitHub" : `Relic on GitHub, ${stars} stars`}
      className={`hidden items-center gap-2 font-mono text-sm text-foreground/75 transition-colors hover:text-foreground md:flex ${focusRing}`}
    >
      <Image src="/github-logo-dark.svg" alt="" width={18} height={18} className="dark:invert" />
      {stars !== null && (stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : stars)}
    </a>
  );
}

export function Header({ showLogout = false }: HeaderProps) {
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
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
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
      {label}
      {external && <ArrowUpRight className="size-3.5" aria-hidden="true" />}
    </Link>
  ));

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background text-sm">
      <div
        className={`flex items-center ${showLogout ? "mx-auto h-14 max-w-5xl px-4 sm:h-16 sm:px-6 lg:px-12" : "site-container h-16 md:h-[4.5rem]"}`}
      >
        <Link
          href="/"
          aria-label="Relic home"
          className={`shrink-0 py-2 ${focusRing}`}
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
          <button type="button" onClick={handleLogout} className={`ml-auto text-base ${navLink}`}>
            Log out
          </button>
        ) : (
          <>
            <nav
              aria-label="Primary"
              className="ml-8 hidden items-center gap-5 md:flex lg:ml-12 lg:gap-7"
            >
              {links}
            </nav>
            <div className="ml-auto flex items-center gap-3 sm:gap-5 lg:gap-6">
              <GitHubLink />
              <Link
                href={showDashboardLink ? "/dashboard" : "/login"}
                className={`py-2 font-medium transition-colors hover:text-foreground/65 ${focusRing}`}
              >
                {showDashboardLink ? "Dashboard" : "Log in"}
              </Link>
              <ViewControls />
              <button
                ref={menuButton}
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className={`-mr-2 p-2 md:hidden ${focusRing}`}
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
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
          aria-label="Primary"
          className="site-container site-enter flex max-h-[calc(100dvh-4rem)] flex-col gap-1 overflow-y-auto border-t border-border py-3 text-base md:hidden"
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
