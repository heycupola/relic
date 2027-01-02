"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import {
  BookOpen,
  Building2,
  Download,
  Folder,
  History,
  House,
  LogOut,
  MonitorSmartphone,
  Search,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "@/components/logo";
import { ViewControls } from "@/components/view-controls";
import { authClient } from "@/lib/auth";
import { UNLOCK_DEVICE_PATH } from "@/lib/device-code-link";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { DOWNLOAD_PATH, SITE_DOCS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SidebarPromo } from "./app-promos";
import { CommandPalette } from "./command-palette";
import { PlanBadge } from "./primitives";

const TABS = [
  { href: "/dashboard", label: "dashboard.nav.overview", icon: House },
  { href: "/dashboard/projects", label: "dashboard.nav.projects", icon: Folder },
  { href: "/dashboard/activity", label: "dashboard.nav.activity", icon: History },
  { href: "/dashboard/organization", label: "dashboard.nav.organization", icon: Building2 },
  { href: "/dashboard/settings", label: "dashboard.nav.settings", icon: Settings },
] as const;

const railLink =
  "flex min-h-11 w-full items-center gap-3 px-6 text-start text-sm font-medium text-foreground/80 transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-[current=page]:bg-electric-ink/10 aria-[current=page]:text-ink";
const barLink = `inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`;

/** The rail on wide screens; a top bar with scrolling tabs everywhere else. */
export function DashboardNav() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const { data: session } = authClient.useSession();
  const user = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");

  const [paletteOpen, setPaletteOpen] = useState(false);
  const pages = useMemo(
    () => [
      ...TABS.map(({ href, label, icon }) => ({ href, label: t(label), icon })),
      { href: UNLOCK_DEVICE_PATH, label: t("unlockDevice.title"), icon: MonitorSmartphone },
      { href: DOWNLOAD_PATH, label: t("download.all"), icon: Download },
    ],
    [t],
  );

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
      className={`group inline-flex min-h-11 items-center ${focusRing}`}
    >
      <Logo />
    </Link>
  );

  return (
    <div className="sticky top-0 z-40 bg-background lg:static lg:bg-transparent">
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        pages={pages}
        signedIn={Boolean(session?.user)}
      />
      <div className="lg:hidden">
        <div className="px-5 sm:px-6 flex h-16 items-center justify-between pt-[env(safe-area-inset-top)]">
          {home}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={t("dashboard.nav.jump")}
              className={`${barLink} min-w-11 justify-center`}
            >
              <Search className="size-[1.125rem]" aria-hidden="true" />
            </button>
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
          className="scrollbar-none flex gap-6 overflow-x-auto border-b border-border px-5 sm:px-6"
        >
          {TABS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className="inline-flex min-h-12 shrink-0 items-center border-b-2 border-transparent text-sm font-medium text-foreground/65 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-[current=page]:border-electric-ink aria-[current=page]:text-foreground"
            >
              {t(label)}
            </Link>
          ))}
        </nav>
      </div>

      <div className="sticky top-0 hidden h-dvh flex-col overflow-y-auto lg:flex">
        <div className="flex h-[4.5rem] shrink-0 items-center border-b border-border px-6">
          {home}
        </div>
        {/* The icon and the text of the search box stand in the same columns as those of the links. */}
        <div className="p-4">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-keyshortcuts="Meta+K Control+K"
            className={`flex min-h-10 w-full items-center gap-3 border border-foreground/20 ps-[calc(0.5rem-1px)] pe-3 text-start text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground ${focusRing}`}
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{t("dashboard.nav.jump")}</span>
            <kbd className="font-sans text-xs text-muted-foreground">⌘K</kbd>
          </button>
        </div>
        <nav aria-label={t("common.dashboard")} className="flex-1">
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
        {/* The overview shows every app, so the rail stays quiet there. */}
        {pathname !== "/dashboard" && <SidebarPromo />}
        <div className="border-t border-border py-2">
          <Link href={DOWNLOAD_PATH} className={railLink}>
            <Download className="size-4 shrink-0" aria-hidden="true" />
            {t("download.all")}
          </Link>
          <a href={SITE_DOCS_URL} target="_blank" rel="noopener noreferrer" className={railLink}>
            <BookOpen className="size-4 shrink-0" aria-hidden="true" />
            {t("common.docs")}
          </a>
          <button type="button" onClick={handleLogout} className={railLink}>
            <LogOut className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
            {t("common.logout")}
          </button>
        </div>
        <div className="flex min-h-[4.5rem] shrink-0 items-center gap-3 border-t border-border ps-6 pe-4">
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
          {user && <PlanBadge hasPro={user.hasPro} planName={user.planName} />}
          <ViewControls themeOnly />
        </div>
      </div>
    </div>
  );
}
