"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { type ComponentType, useSyncExternalStore } from "react";
import {
  ChromePicture,
  EditorPicture,
  MenuBarPicture,
  TerminalPicture,
} from "@/components/client-pictures";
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
  Picture: ComponentType<{ className?: string }>;
}

const MAC: App = {
  id: "mac",
  title: "home.clientDesktop",
  text: "home.clientDesktopText",
  Picture: MenuBarPicture,
};
const CLI: App = {
  id: "cli",
  title: "home.clientCli",
  text: "download.cliText",
  Picture: TerminalPicture,
};
const EDITOR: App = {
  id: "editor",
  title: "home.clientEditor",
  text: "download.editorText",
  Picture: EditorPicture,
};
const CHROME: App = {
  id: "chrome",
  title: "home.clientChrome",
  text: "home.clientChromeText",
  Picture: ChromePicture,
};

function useIsMac() {
  return useSyncExternalStore(
    () => () => {},
    () => isMac(navigator.userAgent),
    () => false,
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
      className={cn(
        "p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        focusRing,
        className,
      )}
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
            className="group relative min-w-0 bg-background px-5 py-4 text-sm transition-colors hover:bg-muted/30 sm:px-6 md:py-6"
          >
            <app.Picture className="mb-4 max-md:hidden" />
            <h3>
              <PromoLink app={app} place="overview" />
            </h3>
            <p className="mt-1 leading-relaxed text-pretty text-foreground/65">{t(app.text)}</p>
          </li>
        ))}
      </ul>
    </DashboardCard>
  );
}

/**
 * The CLI and terminal UI above the account in the rail. A low window shows it without its text and
 * a very low one hides it, so the rail never scrolls because of it.
 */
export function SidebarPromo() {
  const { t } = useI18n();
  const [dismissed, dismiss] = useDismissed("relic:sidebar-app-dismissed");
  if (dismissed) return null;

  return (
    <aside
      aria-label={t("download.everywhere")}
      className="group relative mx-4 mb-4 border border-border transition-colors hover:border-foreground/40 [@media(max-height:47rem)]:hidden"
    >
      {/* This height ends the picture under its highlighted row. */}
      <CLI.Picture className="h-[5.625rem] border-0 border-b" />
      <div className="px-3 py-2.5 text-sm">
        <PromoLink app={CLI} place="sidebar" />
        <p className="mt-0.5 text-xs leading-5 text-pretty text-foreground/65 [@media(max-height:50rem)]:hidden">
          {t(CLI.text)}
        </p>
      </div>
      {/* It stands at the end of the pictured window's bar, which reads left to right in every language. */}
      <HideButton
        onClick={dismiss}
        className="absolute top-2 right-2.5 z-10 hover:bg-transparent"
      />
    </aside>
  );
}
