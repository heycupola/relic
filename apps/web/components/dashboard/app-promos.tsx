"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { type ComponentType, useSyncExternalStore } from "react";
import { ChromeScene, EditorScene, MenuBarScene, TerminalScene } from "@/components/client-scenes";
import { useDismissed } from "@/hooks/useDismissed";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { isMac } from "@/lib/install-method";
import { trackWebEvent } from "@/lib/posthog";
import { DOWNLOAD_PATH } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { DashboardCard } from "./primitives";

interface App {
  /** The place of the app on the download page. The CLI is at its top. */
  id: string;
  title: MessageKey;
  text: MessageKey;
  Scene: ComponentType;
}

const MAC: App = {
  id: "mac",
  title: "home.clientDesktop",
  text: "home.clientDesktopText",
  Scene: MenuBarScene,
};
const CLI: App = {
  id: "cli",
  title: "home.clientCli",
  text: "home.clientCliText",
  Scene: TerminalScene,
};
const EDITOR: App = {
  id: "editor",
  title: "home.clientEditor",
  text: "home.clientEditorText",
  Scene: EditorScene,
};
const CHROME: App = {
  id: "chrome",
  title: "home.clientChrome",
  text: "home.clientChromeText",
  Scene: ChromeScene,
};

function useIsMac() {
  return useSyncExternalStore(
    () => () => {},
    () => isMac(navigator.userAgent),
    () => false,
  );
}

/** A scene from the download page at half its size. */
function MiniScene({ Scene }: { Scene: ComponentType }) {
  return (
    <div aria-hidden="true" dir="ltr" className="relative h-full overflow-hidden bg-muted/40">
      <div className="absolute top-0 left-0 h-[200%] min-h-[23rem] w-[200%] origin-top-left scale-50 p-6 transition-transform duration-300 motion-safe:group-hover:scale-[0.52]">
        <Scene />
      </div>
    </div>
  );
}

function PromoLink({ app, place }: { app: App; place: "overview" | "sidebar" }) {
  const { t } = useI18n();
  return (
    <Link
      href={app === CLI ? DOWNLOAD_PATH : `${DOWNLOAD_PATH}#${app.id}`}
      onClick={() => trackWebEvent("web_app_promo_clicked", { app: app.id, place })}
      className="font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-foreground"
    >
      {t(app.title)}
    </Link>
  );
}

function HideButton({ onClick, className }: { onClick: () => void; className: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t("download.hide")}
      title={t("download.hide")}
      className={`p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${className} ${focusRing}`}
    >
      <X className="size-4" aria-hidden="true" />
    </button>
  );
}

/** The other ways to use Relic, on the overview page. */
export function AppsCard() {
  const { t } = useI18n();
  const mac = useIsMac();
  const [dismissed, dismiss] = useDismissed("relic:apps-dismissed");
  if (dismissed) return null;

  const apps = mac ? [CLI, MAC, EDITOR, CHROME] : [CLI, EDITOR, CHROME];

  return (
    <DashboardCard
      title={t("download.everywhere")}
      action={
        <>
          <Link
            href={DOWNLOAD_PATH}
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 hover:text-foreground ${focusRing}`}
          >
            {t("download.all")}
            <ArrowRight aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          </Link>
          <HideButton onClick={dismiss} className="-me-2" />
        </>
      }
      bodyClassName="p-0 sm:p-0"
    >
      <ul
        className={cn(
          "grid gap-px bg-border",
          mac ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3",
        )}
      >
        {apps.map((app) => (
          <li
            key={app.id}
            className="group relative flex min-w-0 bg-background max-md:items-center md:flex-col"
          >
            <div className="h-48 border-b border-border max-md:hidden">
              <MiniScene Scene={app.Scene} />
            </div>
            <div className="min-w-0 flex-1 px-5 py-4 text-sm transition-colors group-hover:bg-muted/30 sm:px-6">
              <h3>
                <PromoLink app={app} place="overview" />
              </h3>
              <p className="mt-1 leading-relaxed text-pretty text-foreground/65">{t(app.text)}</p>
            </div>
          </li>
        ))}
      </ul>
    </DashboardCard>
  );
}

/** The CLI and terminal UI above the account in the rail, where the window is tall enough for it. */
export function SidebarPromo() {
  const { t } = useI18n();
  const [dismissed, dismiss] = useDismissed("relic:sidebar-app-dismissed");
  if (dismissed) return null;

  return (
    <aside
      aria-label={t("download.everywhere")}
      className="group relative m-4 border border-border transition-colors hover:border-foreground/40 [@media(max-height:47rem)]:hidden"
    >
      <div className="h-28 border-b border-border">
        <MiniScene Scene={CLI.Scene} />
      </div>
      <div className="px-3 py-2.5 text-sm">
        <PromoLink app={CLI} place="sidebar" />
        <p className="mt-0.5 text-xs leading-5 text-pretty text-foreground/65">{t(CLI.text)}</p>
      </div>
      <HideButton onClick={dismiss} className="absolute end-0 top-0 z-10 bg-background/80" />
    </aside>
  );
}
