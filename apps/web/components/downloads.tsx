"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight, Download } from "lucide-react";
import Link from "next/link";
import { type ComponentType, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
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
import { focusRing, secondaryButton } from "@/lib/styles";
import {
  ChromeScene,
  CommandScene,
  EditorScene,
  MenuBarScene,
  TerminalScene,
  WebScene,
} from "./client-scenes";
import { CopyCommand } from "./copy-command";
import { DotField } from "./dots";
import { Installer } from "./installer";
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

/** A file, a store or a page of the app. The app routes are left to `Link`. */
function DownloadButton({ href, label }: { href: string; label: MessageKey }) {
  const { t } = useI18n();
  const className = `inline-flex min-h-11 items-center gap-2 px-4 text-sm font-medium ${secondaryButton}`;
  if (href.startsWith("/") && href !== MAC_DOWNLOAD_PATH) {
    return (
      <Link href={href} className={className}>
        {t(label)}
      </Link>
    );
  }
  const external = href.startsWith("https:");
  const Icon = external ? ArrowUpRight : Download;
  return (
    <a
      href={href}
      className={className}
      {...(external && { target: "_blank", rel: "noopener noreferrer" })}
    >
      {t(label)}
      <Icon className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
    </a>
  );
}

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
      dir="ltr"
      className={cn("relative shrink-0 overflow-hidden border-b border-border", className)}
    >
      <DotField />
      <Fragment key={String(seen)}>{children}</Fragment>
    </div>
  );
}

interface App {
  /** The place of the app on the page, such as `/download#mac`. */
  id: string;
  title: MessageKey;
  text: MessageKey;
  needs?: MessageKey;
  docs: string;
  action: { href: string; label: MessageKey };
  Scene: ComponentType;
}

const APPS: App[] = [
  {
    id: "mac",
    title: "home.clientDesktop",
    text: "home.clientDesktopText",
    needs: "download.macNeeds",
    docs: "desktop-app",
    action: { href: MAC_DOWNLOAD_PATH, label: "download.mac" },
    Scene: MenuBarScene,
  },
  {
    id: "editor",
    title: "home.clientEditor",
    text: "home.clientEditorText",
    needs: "download.needsCli",
    docs: "editor",
    action: { href: SITE_VSCODE_URL, label: "home.clientEditorAction" },
    Scene: EditorScene,
  },
  {
    id: "chrome",
    title: "home.clientChrome",
    text: "home.clientChromeText",
    needs: "download.needsCli",
    docs: "browser-extension",
    action: { href: SITE_CHROME_URL, label: "download.chrome" },
    Scene: ChromeScene,
  },
  {
    id: "web",
    title: "home.clientWeb",
    text: "home.clientWebText",
    docs: "web-vault",
    action: { href: "/dashboard/projects", label: "home.clientWebAction" },
    Scene: WebScene,
  },
];

/** Every way to use Relic on one screen: the CLI and terminal UI, with the apps beside them. */
export function DownloadGrid() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("download.everywhere")}>
      <div className="mx-auto grid w-full max-w-5xl gap-px bg-border lg:grid-cols-[11fr_10fr]">
        <article id="cli" className="flex min-w-0 scroll-mt-20 flex-col bg-background">
          <Preview className="h-[21rem] sm:h-[23rem] lg:h-auto lg:min-h-[22rem] lg:flex-1">
            {/* Both windows are drawn larger and scaled down, so their lines fit side by side. */}
            <div className="absolute top-0 left-0 h-[125%] w-[125%] origin-top-left scale-80 p-6 sm:p-10 lg:ps-[3.75rem]">
              <div className="h-[19rem] sm:h-[20rem] sm:w-[94%]">
                <TerminalScene />
              </div>
              <div className="absolute right-6 bottom-6 w-[23rem] max-w-[90%] shadow-[0_24px_60px_-24px_rgb(0_0_0/0.5)] sm:right-10 sm:bottom-10">
                <CommandScene />
              </div>
            </div>
          </Preview>
          <div className="px-5 py-6 sm:px-8 lg:ps-12 lg:pe-6">
            <h2 className="text-xl font-medium tracking-tight">{t("home.clientCli")}</h2>
            <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
              {t("home.clientCliText")}
            </p>
            <div className="mt-4">
              <Installer />
            </div>
          </div>
        </article>
        <ul className="grid min-w-0 gap-px sm:grid-cols-2">
          {APPS.map(({ id, title, text, needs, docs, action, Scene }) => (
            <li
              key={id}
              id={id}
              className="group flex min-w-0 scroll-mt-20 bg-background sm:flex-col"
            >
              <Preview className="w-[36%] max-sm:border-e max-sm:border-b-0 sm:h-36 sm:w-auto">
                <div className="absolute top-0 left-0 h-[23rem] w-[30rem] origin-top-left scale-50 p-6 transition-transform duration-300 motion-safe:group-hover:scale-[0.52] sm:w-[200%]">
                  <Scene />
                </div>
              </Preview>
              <div className="flex min-w-0 flex-1 flex-col px-5 py-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-medium">{t(title)}</h2>
                  <a
                    href={`${SITE_DOCS_URL}/guides/${docs}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`relative shrink-0 text-xs text-foreground/60 transition-colors after:absolute after:-inset-3 hover:text-foreground ${focusRing}`}
                  >
                    {t("home.clientsDocs")}
                  </a>
                </div>
                <p className="mt-1 text-sm leading-relaxed text-pretty text-foreground/70">
                  {t(text)}
                </p>
                {needs && (
                  <p className="mt-1 text-xs leading-5 text-pretty text-foreground/60">
                    {t(needs)}
                  </p>
                )}
                <div className="mt-auto pt-4">
                  <DownloadButton {...action} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </SectionWrapper>
  );
}

/** The CLI as an archive for each system, and the other ways to set up the apps. */
export function DownloadFiles({ release }: { release?: { version: string; href: string } }) {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("download.files")} id="files">
      <div className="site-container">
        <SectionHead title={t("download.files")}>
          {release && (
            <SectionLink href={release.href}>
              {t("download.release", { version: release.version })}
            </SectionLink>
          )}
        </SectionHead>
      </div>
      <div className="mx-auto grid w-full max-w-5xl border-t border-border max-lg:divide-y lg:grid-cols-2 lg:divide-x divide-border">
        <div className="min-w-0 py-6">
          <h3 className="mb-2 px-5 font-medium sm:px-8 lg:ps-12">{t("home.clientCli")}</h3>
          <ul>
            {FILES.map(({ system, chip, file }) => (
              <li key={file}>
                <a
                  href={`${LATEST}/${file}`}
                  className="group flex min-h-12 items-center gap-2.5 px-5 text-sm transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:px-8 lg:ps-12"
                >
                  <span className="font-medium">{system}</span>
                  <span className="whitespace-nowrap text-foreground/60">{chip}</span>
                  <Download
                    className="ms-auto size-4 shrink-0 text-foreground/50 transition-colors group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </a>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0 space-y-6 px-5 py-6 sm:px-8 lg:pe-12">
          <div>
            <h3 className="mb-3 font-medium">{t("home.clientDesktop")}</h3>
            <CopyCommand command={DESKTOP_INSTALL_COMMAND} compact />
          </div>
          <div>
            <h3 className="font-medium">{t("home.clientChrome")}</h3>
            <p className="mt-1 mb-3 text-sm text-foreground/65">{t("download.connect")}</p>
            <CopyCommand command="relic browser install" compact />
          </div>
          <div className="flex items-center justify-between gap-4">
            <h3 className="font-medium">{t("home.clientEditor")}</h3>
            <SectionLink href={SITE_OPENVSX_URL}>{t("home.clientEditorAlt")}</SectionLink>
          </div>
        </div>
      </div>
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
            <Link
              href={href}
              {...(href.startsWith("https:") && { target: "_blank", rel: "noopener noreferrer" })}
              className={`group flex-1 px-5 py-6 transition-colors hover:bg-muted/30 sm:px-8 sm:py-7 ${focusRing} focus-visible:-outline-offset-2`}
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
            </Link>
          </li>
        ))}
      </ul>
    </SectionWrapper>
  );
}
