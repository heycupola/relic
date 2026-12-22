import type { Metadata } from "next";
import { DashboardNav } from "@/components/dashboard/dashboard-nav";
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
      <div className="mx-auto grid w-full max-w-[100rem] flex-1 border-border min-[100rem]:border-x grid-cols-1 max-lg:content-start lg:grid-cols-[15.5rem_minmax(0,1fr)]">
        <DashboardNav />
        <div className="flex min-w-0 flex-col border-border lg:border-s">
          <main id="dashboard-content" className="-mb-px flex flex-1 scroll-mt-28 flex-col">
            {children}
          </main>
          <MinifiedFooter className="max-w-none sm:px-6 lg:px-6" />
        </div>
      </div>
    </div>
  );
}
