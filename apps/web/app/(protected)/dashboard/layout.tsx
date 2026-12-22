import type { Metadata } from "next";
import { ContainerLines } from "@/components/container-lines";
import { DashboardNav } from "@/components/dashboard/dashboard-nav";
import { Header } from "@/components/header";
import { MinifiedFooter } from "@/components/minified-footer";
import { Trans } from "@/lib/i18n";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s — Relic" },
  robots: { index: false, follow: false },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#dashboard-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:start-4 focus:z-[100] focus:bg-foreground focus:px-4 focus:py-2 focus:text-background"
      >
        <Trans id="dashboard.nav.skip" />
      </a>
      <ContainerLines />
      <Header showLogout />
      <DashboardNav />
      <main
        id="dashboard-content"
        className="site-container flex-1 scroll-mt-20 pt-8 pb-12 sm:pt-10 sm:pb-16"
      >
        {children}
      </main>
      <MinifiedFooter />
    </div>
  );
}
