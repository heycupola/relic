"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, ArrowUpRight, Download } from "lucide-react";
import Link from "next/link";
import { type ComponentType, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import {
  AGENTS_PATH,
  MAC_DOWNLOAD_PATH,
  SITE_CHROME_URL,
  SITE_DOCS_URL,
  SITE_OPENVSX_URL,
  SITE_RELEASES_URL,
  SITE_VSCODE_URL,
} from "@/lib/site";
import { DESKTOP_INSTALL_COMMAND } from "@/lib/site-copy";
import { focusRing, primaryButton } from "@/lib/styles";
import { ChromePicture, EditorPicture, WebPicture } from "./client-pictures";
import { MacScene, TerminalScene } from "./client-scenes";
import { CopyCommand } from "./copy-command";
import { DotField } from "./dots";
import { Installer } from "./installer";
import { LocaleLink } from "./locale-link";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

// GitHub keeps `latest` on the CLI: desktop releases are never marked as the latest one.
const LATEST = `${SITE_RELEASES_URL}/latest/download`;
const FILES = [
  { system: "macOS", chip: "Apple silicon", file: "relic-darwin-arm64.tar.gz" },
  { system: "macOS", chip: "Intel", file: "relic-darwin-x64.tar.gz" },
  { system: "Linux", chip: "x64", file: "relic-linux-x64.tar.gz" },
  { system: "Windows", chip: "x64", file: "relic-win32-x64.zip" },
] as const;

const SERVERS: { title: string | { id: MessageKey }; text: MessageKey; href: string }[] = [
  { title: { id: "agents.title" }, text: "download.agentsText", href: AGENTS_PATH },
  {
    title: "GitHub Actions",
    text: "download.actionsText",
    href: `${SITE_DOCS_URL}/guides/ci-cd-integration`,
  },
  {
    title: "Kubernetes",
    text: "download.kubernetesText",
    href: `${SITE_DOCS_URL}/guides/kubernetes`,
  },
];

/** Plays a scene from its start when it comes into view. */
function Preview({ children, className }: { children: ReactNode; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      { threshold: 0.4 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cn("relative shrink-0 overflow-hidden", className)}
    >
      <DotField />
      <Fragment key={String(seen)}>{children}</Fragment>
    </div>
  );
}

const APPS: {
  /** The place of the app on the page, such as `/download#mac`. */
  id: string;
  title: MessageKey;
  text: MessageKey;
  action: { href: string; label: MessageKey };
  Picture: ComponentType;
}[] = [
  {
    id: "editor",
    title: "home.clientEditor",
    text: "download.editorText",
    action: { href: SITE_VSCODE_URL, label: "dashboard.commands.install" },
    Picture: EditorPicture,
  },
  {
    id: "chrome",
    title: "home.clientChrome",
    text: "home.clientChromeText",
    action: { href: SITE_CHROME_URL, label: "dashboard.commands.install" },
    Picture: ChromePicture,
  },
  {
    id: "web",
    title: "home.clientWeb",
    text: "download.webText",
    action: { href: "/dashboard/projects", label: "download.open" },
    Picture: WebPicture,
  },
];

interface AppActionProps {
  /** The app, as analytics names it. */
  app: string;
  href: string;
  label: MessageKey;
  /** The element that names the app. "Install" alone does not say what it installs. */
  describedBy: string;
}

/** The one action of an app. Its link covers the whole card. */
function AppAction({ app, href, label, describedBy }: AppActionProps) {
  const { t } = useI18n();
  const id = `${describedBy}-action`;
  const external = href.startsWith("https:");
  const Icon = external ? ArrowUpRight : ArrowRight;
  const link = {
    href,
    id,
    onClick: () => trackWebEvent("web_download_clicked", { app, place: "download" }),
    "aria-labelledby": `${id} ${describedBy}`,
    className:
      "mt-auto inline-flex items-center gap-1.5 self-start text-sm font-medium text-foreground/80 transition-colors group-hover:text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-foreground",
    children: (
      <>
        {t(label)}
        <Icon className="size-4 rtl:-scale-x-100" aria-hidden="true" />
      </>
    ),
  };
  if (!external) return <LocaleLink {...link} />;
  return <a {...link} target="_blank" rel="noopener noreferrer" />;
}

/** Every way to use Relic on one screen: the CLI and terminal UI, the Mac app, then a card for each other app. */
export function DownloadGrid() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("home.clients")}>
      <div className="mx-auto w-full max-w-5xl">
        <article id="cli" className="grid scroll-mt-20 lg:grid-cols-[11fr_9fr]">
          <div className="min-w-0 px-5 py-6 sm:px-8 sm:py-8 lg:py-10 lg:ps-12">
            <h2 className="site-heading">{t("home.clientCli")}</h2>
            <p className="mt-2 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
              {t("download.first")}
            </p>
            <div className="mt-4">
              <Installer place="download" />
            </div>
          </div>
          <Preview className="h-[17rem] border-t border-border sm:h-[19rem] lg:h-auto lg:min-h-[17.5rem] lg:border-s lg:border-t-0">
            {/* The window is drawn larger and scaled down, so its lines fit. Its lower border is out of view. */}
            <div className="absolute top-0 left-0 h-[calc(125%+2px)] w-[125%] origin-top-left scale-80 px-6 pt-8 sm:px-10 sm:pt-10 lg:pe-[3.75rem]">
              <TerminalScene />
            </div>
          </Preview>
        </article>
        <article
          id="mac"
          className="grid scroll-mt-20 border-t border-border lg:grid-cols-[11fr_9fr]"
        >
          <div className="flex min-w-0 flex-col items-start justify-center px-5 py-6 sm:px-8 sm:py-8 lg:order-last lg:pe-12">
            <h2 className="site-heading">{t("home.clientDesktop")}</h2>
            <p className="mt-2 max-w-md text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
              {t("home.clientDesktopText")}
            </p>
            <a
              href={MAC_DOWNLOAD_PATH}
              onClick={() =>
                trackWebEvent("web_download_clicked", { app: "mac", place: "download" })
              }
              className={`mt-5 inline-flex min-h-11 items-center gap-2 px-5 text-sm ${primaryButton}`}
            >
              {t("download.mac")}
              <Download className="size-4" aria-hidden="true" />
            </a>
            <p className="mt-3 text-sm text-foreground/60">{t("download.macNeeds")}</p>
          </div>
          <Preview className="h-[19rem] border-t border-border lg:h-[21rem] lg:border-e lg:border-t-0">
            {/* Drawn larger and scaled down, like the terminal. Its lower border is out of view. */}
            <div className="absolute top-0 left-0 h-[calc(125%+2px)] w-[125%] origin-top-left scale-80 px-6 pt-8 sm:px-10 sm:pt-10 lg:ps-[3.75rem]">
              <MacScene />
            </div>
          </Preview>
        </article>
        <ul className="grid gap-x-4 gap-y-8 border-t border-border px-5 py-6 sm:grid-cols-3 sm:gap-x-6 sm:px-8 sm:py-8 lg:px-12 lg:pt-7">
          {APPS.map(({ id, title, text, action, Picture }) => (
            <li key={id} id={id} className="group relative flex min-w-0 scroll-mt-20 flex-col">
              <Picture />
              <h2 id={`${id}-name`} className="mt-4 font-medium">
                {t(title)}
              </h2>
              <p className="mt-0.5 mb-3 text-sm leading-relaxed text-pretty text-foreground/60">
                {t(text)}
              </p>
              <AppAction {...action} app={id} describedBy={`${id}-name`} />
            </li>
          ))}
        </ul>
      </div>
    </SectionWrapper>
  );
}

interface MethodProps {
  title: MessageKey;
  note?: ReactNode;
  docs: string;
  children: ReactNode;
}

function Method({ title, note, docs, children }: MethodProps) {
  const { t } = useI18n();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 px-5 py-3.5 sm:px-8 md:min-h-20 md:grid-cols-[14rem_minmax(0,1fr)_auto] lg:grid-cols-[17rem_minmax(0,1fr)_auto] lg:px-12">
      <div className="min-w-0">
        <h3 className="font-medium">{t(title)}</h3>
        {note && <div className="text-sm text-pretty text-foreground/60">{note}</div>}
      </div>
      <div className="min-w-0 max-md:order-last max-md:col-span-2">{children}</div>
      <SectionLink href={`${SITE_DOCS_URL}/guides/${docs}`}>{t("home.clientsDocs")}</SectionLink>
    </li>
  );
}

/** The other ways to install each app, one row for each. */
export function DownloadMethods({ release }: { release?: { version: string; href: string } }) {
  const { t } = useI18n();
  const file =
    "inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground";
  return (
    <SectionWrapper label={t("common.installMethods")} id="methods">
      <div className="site-container">
        <SectionHead title={t("common.installMethods")} />
      </div>
      <ul className="mx-auto w-full max-w-5xl divide-y divide-border border-t border-border">
        <Method
          title="home.clientCli"
          docs="cli"
          note={
            release && (
              <Link
                href={release.href}
                className={`transition-colors hover:text-foreground ${focusRing}`}
              >
                {t("download.release", { version: release.version })}
              </Link>
            )
          }
        >
          <ul className="flex flex-wrap gap-x-5">
            {FILES.map(({ system, chip, file: name }) => (
              <li key={name}>
                <a
                  href={`${LATEST}/${name}`}
                  onClick={() =>
                    trackWebEvent("web_download_clicked", {
                      app: "cli",
                      file: name,
                      place: "download",
                    })
                  }
                  className={cn(file, focusRing)}
                >
                  {system} {chip}
                  <Download className="size-3.5" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </Method>
        <Method title="home.clientDesktop" docs="desktop-app">
          <CopyCommand
            command={DESKTOP_INSTALL_COMMAND}
            bare
            onCopy={() =>
              trackWebEvent("web_download_clicked", {
                app: "mac",
                method: "brew",
                place: "download",
              })
            }
          />
        </Method>
        <Method title="home.clientEditor" docs="editor">
          <SectionLink href={SITE_OPENVSX_URL}>{t("home.clientEditorAlt")}</SectionLink>
        </Method>
        <Method title="home.clientChrome" docs="browser-extension" note={t("download.connect")}>
          <CopyCommand command="relic browser install" bare />
        </Method>
      </ul>
    </SectionWrapper>
  );
}

export function DownloadServers() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("download.more")} id="servers">
      <div className="site-container">
        <SectionHead title={t("download.more")} />
      </div>
      <ul className="mx-auto grid w-full max-w-5xl divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
        {SERVERS.map(({ title, text, href }) => (
          <li key={href} className="flex min-w-0">
            <LocaleLink
              href={href}
              {...(href.startsWith("https:") && { target: "_blank", rel: "noopener noreferrer" })}
              className={`group flex-1 px-5 py-6 transition-colors hover:bg-muted/30 sm:px-8 sm:py-7 lg:in-[li:first-child]:ps-12 lg:in-[li:last-child]:pe-12 ${focusRing} focus-visible:-outline-offset-2`}
            >
              <h3 className="flex items-center justify-between gap-4 font-medium">
                {typeof title === "string" ? title : t(title.id)}
                <ArrowUpRight
                  className="size-4 shrink-0 text-foreground/50 transition-colors group-hover:text-foreground rtl:-scale-x-100"
                  aria-hidden="true"
                />
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-pretty text-foreground/65">
                {t(text)}
              </p>
            </LocaleLink>
          </li>
        ))}
      </ul>
    </SectionWrapper>
  );
}
