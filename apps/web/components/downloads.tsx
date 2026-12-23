"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight, Download } from "lucide-react";
import Link from "next/link";
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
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
import { focusRing, primaryButton } from "@/lib/styles";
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

/** A file, a store or a place on this page. The app routes are left to `Link`. */
export function DownloadButton({ href, label }: { href: string; label: MessageKey }) {
  const { t } = useI18n();
  const className = `inline-flex min-h-11 items-center gap-2 px-5 text-sm ${primaryButton}`;
  if (href.startsWith("/") && href !== MAC_DOWNLOAD_PATH) {
    return (
      <Link href={href} className={className}>
        {t(label)}
      </Link>
    );
  }
  const external = href.startsWith("https:");
  return (
    <a
      href={href}
      className={className}
      {...(external && { target: "_blank", rel: "noopener noreferrer" })}
    >
      {!external && <Download className="size-4" aria-hidden="true" />}
      {t(label)}
      {external && <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />}
    </a>
  );
}

/** The terminal UI, with the same project in the CLI beside it. */
function TerminalShowcase() {
  return (
    <div className="grid gap-4 sm:gap-6 lg:grid-cols-[3fr_2fr]">
      <div className="h-[21rem] sm:h-[24rem]">
        <TerminalScene />
      </div>
      <div className="lg:h-[24rem]">
        <CommandScene />
      </div>
    </div>
  );
}

export function DownloadCli({ release }: { release?: { version: string; href: string } }) {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("home.clientCli")} id="cli">
      <div className="site-container">
        <SectionHead title={t("home.clientCli")} lead={t("download.first")}>
          {release && (
            <SectionLink href={release.href}>
              {t("download.release", { version: release.version })}
            </SectionLink>
          )}
        </SectionHead>
      </div>
      <div className="mx-auto w-full max-w-5xl border-t border-border">
        <Stage Scene={TerminalShowcase} className="lg:px-12" sceneClassName="h-auto" />
        <div className="border-t border-border">
          <h3 className="px-5 pt-6 pb-4 font-medium sm:px-8 lg:px-12">{t("download.files")}</h3>
          <ul className="grid gap-px border-t border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {FILES.map(({ system, chip, file }) => (
              <li key={file} className="flex bg-background">
                <a
                  href={`${LATEST}/${file}`}
                  className="group flex min-h-14 flex-1 items-center gap-2.5 px-5 text-sm transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:px-8 lg:px-6 lg:in-[li:first-child]:ps-12 lg:in-[li:last-child]:pe-12"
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
      </div>
    </SectionWrapper>
  );
}

/** Plays a scene from its start when it comes into view. */
function Stage({
  Scene,
  className,
  sceneClassName = "h-[23rem]",
}: {
  Scene: ComponentType;
  className?: string;
  sceneClassName?: string;
}) {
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
      className={cn("relative overflow-hidden px-4 py-6 sm:px-8 sm:py-10", className)}
    >
      <DotField />
      <div key={String(seen)} className={cn("relative", sceneClassName)}>
        <Scene />
      </div>
    </div>
  );
}

interface AppProps {
  id: string;
  title: MessageKey;
  text: MessageKey;
  needs?: MessageKey;
  children: ReactNode;
}

function AppText({
  id,
  title,
  text,
  needs,
  children,
  className,
}: AppProps & { className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("flex min-w-0 flex-col px-5 py-6 sm:px-8 sm:py-8", className)}>
      <h3 id={id} className="scroll-mt-28 text-lg font-medium tracking-tight">
        {t(title)}
      </h3>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
        {t(text)}
      </p>
      {needs && <p className="mt-2 text-sm text-foreground/55">{t(needs)}</p>}
      <div className="mt-6 space-y-4">{children}</div>
    </div>
  );
}

export function DownloadApps() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("download.apps")} id="apps">
      <div className="site-container">
        <SectionHead title={t("download.apps")} />
      </div>
      <div className="mx-auto w-full max-w-5xl divide-y divide-border border-t border-border">
        <div className="grid md:grid-cols-2">
          <Stage Scene={MenuBarScene} className="border-border md:order-2 md:border-s" />
          <AppText
            id="mac"
            title="home.clientDesktop"
            text="home.clientDesktopText"
            needs="download.macNeeds"
            className="border-border max-md:border-t md:justify-center lg:ps-12"
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <DownloadButton href={MAC_DOWNLOAD_PATH} label="download.mac" />
              <SectionLink href={`${SITE_DOCS_URL}/guides/desktop-app`}>
                {t("home.clientsDocs")}
              </SectionLink>
            </div>
            <CopyCommand command={DESKTOP_INSTALL_COMMAND} compact />
          </AppText>
        </div>
        <div className="grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="min-w-0">
            <Stage Scene={EditorScene} className="border-b border-border" />
            <AppText
              id="editor"
              title="home.clientEditor"
              text="home.clientEditorText"
              needs="download.needsCli"
              className="lg:ps-12"
            >
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <DownloadButton href={SITE_VSCODE_URL} label="home.clientEditorAction" />
                <SectionLink href={SITE_OPENVSX_URL}>{t("home.clientEditorAlt")}</SectionLink>
              </div>
            </AppText>
          </div>
          <div className="min-w-0">
            <Stage Scene={ChromeScene} className="border-b border-border" />
            <AppText
              id="chrome"
              title="home.clientChrome"
              text="home.clientChromeText"
              needs="download.needsCli"
              className="lg:pe-12"
            >
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <DownloadButton href={SITE_CHROME_URL} label="download.chrome" />
                <SectionLink href={`${SITE_DOCS_URL}/guides/browser-extension`}>
                  {t("home.clientsDocs")}
                </SectionLink>
              </div>
              <div>
                <p className="mb-2 text-sm text-foreground/70">{t("download.connect")}</p>
                <CopyCommand command="relic browser install" compact />
              </div>
            </AppText>
          </div>
        </div>
        <div className="grid md:grid-cols-[3fr_2fr]">
          <Stage Scene={WebScene} className="border-border md:border-e" />
          <AppText
            id="web"
            title="home.clientWeb"
            text="home.clientWebText"
            className="border-border max-md:border-t md:justify-center lg:pe-12"
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <DownloadButton href="/dashboard/projects" label="home.clientWebAction" />
              <SectionLink href={`${SITE_DOCS_URL}/guides/web-vault`}>
                {t("home.clientsDocs")}
              </SectionLink>
            </div>
          </AppText>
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
