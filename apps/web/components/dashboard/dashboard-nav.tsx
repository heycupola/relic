"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import {
  Activity,
  ArrowUpRight,
  Building2,
  FolderKanban,
  LayoutGrid,
  LogOut,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Logo } from "@/components/logo";
import { ViewControls } from "@/components/view-controls";
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { PlanBadge } from "./primitives";

const TABS = [
  { href: "/dashboard", label: "dashboard.nav.overview", icon: LayoutGrid },
  { href: "/dashboard/projects", label: "dashboard.nav.projects", icon: FolderKanban },
  { href: "/dashboard/activity", label: "dashboard.nav.activity", icon: Activity },
  { href: "/dashboard/organization", label: "dashboard.nav.organization", icon: Building2 },
  { href: "/dashboard/settings", label: "dashboard.nav.settings", icon: Settings },
] as const;

const railLink = `flex min-h-10 w-full items-center gap-3 px-3 text-start text-sm font-medium text-foreground/65 transition-colors hover:bg-muted/60 hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground aria-[current=page]:[&>svg]:text-ink ${focusRing}`;
const barLink = `inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`;

/** The rail on wide screens; a top bar with scrolling tabs everywhere else. */
export function DashboardNav() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const { data: session } = authClient.useSession();
  const user = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");

  const tabsRef = useRef<HTMLElement>(null);

  // The last tabs start off-screen on phones.
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);

  const handleLogout = () => {
    trackWebEvent("web_logout");
    authClient
      .signOut()
      .catch((error: unknown) => {
        console.error("Sign out failed:", error);
      })
      .finally(() => router.push("/"));
  };

  const isCurrent = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));

  const home = (
    <Link
      href="/"
      aria-label={t("common.home")}
      className={`inline-flex min-h-11 items-center ${focusRing}`}
    >
      <Logo />
    </Link>
  );

  return (
    <div className="sticky top-0 z-40 bg-background lg:static">
      <div className="lg:hidden">
        <div className="site-cell flex h-16 items-center justify-between pt-[env(safe-area-inset-top)]">
          {home}
          <div className="flex items-center gap-4">
            <a href={SITE_DOCS_URL} target="_blank" rel="noopener noreferrer" className={barLink}>
              {t("common.docs")}
            </a>
            <button type="button" onClick={handleLogout} className={barLink}>
              {t("common.logout")}
            </button>
            <ViewControls themeOnly />
          </div>
        </div>
        <nav
          ref={tabsRef}
          aria-label={t("common.dashboard")}
          className="scrollbar-none flex gap-6 overflow-x-auto border-y border-border px-5 sm:px-8"
        >
          {TABS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className="inline-flex min-h-12 shrink-0 items-center border-b-2 border-transparent text-sm font-medium text-foreground/65 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
            >
              {t(label)}
            </Link>
          ))}
        </nav>
      </div>

      <div className="sticky top-0 hidden h-dvh flex-col overflow-y-auto lg:flex">
        <div className="flex h-16 shrink-0 items-center px-8">{home}</div>
        <nav aria-label={t("common.dashboard")} className="flex-1 space-y-0.5 px-5 pt-4">
          {TABS.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className={railLink}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {t(label)}
            </Link>
          ))}
        </nav>
        <div className="space-y-0.5 px-5 py-4">
          <a href={SITE_DOCS_URL} target="_blank" rel="noopener noreferrer" className={railLink}>
            <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
            {t("common.docs")}
          </a>
          <button type="button" onClick={handleLogout} className={railLink}>
            <LogOut className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
            {t("common.logout")}
          </button>
        </div>
        <div className="flex min-h-[4.5rem] shrink-0 items-center gap-3 border-t border-border ps-8 pe-5">
          <div className="min-w-0 flex-1">
            {user && (
              <>
                <p dir="auto" className="truncate text-sm font-medium" title={user.name}>
                  {user.name}
                </p>
                <p dir="ltr" className="truncate text-xs text-foreground/65" title={user.email}>
                  {user.email}
                </p>
              </>
            )}
          </div>
          {user && <PlanBadge hasPro={user.hasPro} />}
          <ViewControls themeOnly />
        </div>
      </div>
    </div>
  );
}
