"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";
import { PlanBadge } from "./primitives";

const TABS = [
  { href: "/dashboard", label: "dashboard.nav.overview" },
  { href: "/dashboard/projects", label: "dashboard.nav.projects" },
  { href: "/dashboard/activity", label: "dashboard.nav.activity" },
  { href: "/dashboard/organization", label: "dashboard.nav.organization" },
  { href: "/dashboard/settings", label: "dashboard.nav.settings" },
] as const;

export function DashboardNav() {
  const { t } = useI18n();
  const pathname = usePathname();
  const { data: session } = authClient.useSession();
  const user = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");

  return (
    <div className="border-b border-border">
      <div className="site-container flex items-center justify-between gap-5">
        <nav
          aria-label={t("common.dashboard")}
          className="-mb-px flex min-w-0 gap-6 overflow-x-auto sm:gap-8"
        >
          {TABS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={
                pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`))
                  ? "page"
                  : undefined
              }
              className={`inline-flex min-h-11 items-center border-b border-transparent py-3.5 text-sm font-medium text-foreground/65 transition-colors hover:text-foreground aria-[current=page]:border-current aria-[current=page]:text-ink ${focusRing}`}
            >
              {t(label)}
            </Link>
          ))}
        </nav>
        {user && (
          <div className="flex min-w-0 items-center gap-3">
            <span
              dir="ltr"
              className="hidden truncate font-mono text-xs text-foreground/65 sm:block"
            >
              {user.email}
            </span>
            <PlanBadge hasPro={user.hasPro} />
          </div>
        )}
      </div>
    </div>
  );
}
