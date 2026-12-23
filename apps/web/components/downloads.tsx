"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  AppWindowMac,
  ArrowUpRight,
  CodeXml,
  Download,
  Globe,
  type LucideIcon,
  Puzzle,
  SquareTerminal,
} from "lucide-react";
import Link from "next/link";
import { type ComponentType, type KeyboardEvent, useEffect, useState } from "react";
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
import { Installer } from "./installer";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { tabFromKey } from "./tabs";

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

/** The terminal UI. With room for it, the CLI stands beside it on the same project. */
function TerminalShowcase() {
  return (
    <div className="grid h-full gap-6 lg:grid-cols-[3fr_2fr]">
      <TerminalScene />
      <div className="max-lg:hidden">
        <CommandScene />
      </div>
    </div>
  );
}

const actions = "flex flex-wrap items-center gap-x-5 gap-y-2";

interface Product {
  /** The place of the product on the page, such as `/download#mac`. */
  id: string;
  title: MessageKey;
  text: MessageKey;
  needs: MessageKey | null;
  link: { href: string; label: MessageKey };
  Icon: LucideIcon;
  Scene: ComponentType;
  Action: ComponentType;
}

const PRODUCTS: Product[] = [
  {
    id: "cli",
    title: "home.clientCli",
    text: "home.clientCliText",
    needs: "download.first",
    link: { href: SITE_RELEASES_URL, label: "home.clientCliLink" },
    Icon: SquareTerminal,
    Scene: TerminalShowcase,
    Action: Installer,
  },
  {
    id: "mac",
    title: "home.clientDesktop",
    text: "home.clientDesktopText",
    needs: "download.macNeeds",
    link: { href: `${SITE_DOCS_URL}/guides/desktop-app`, label: "home.clientsDocs" },
    Icon: AppWindowMac,
    Scene: MenuBarScene,
    Action: () => (
      <div className="space-y-4">
        <DownloadButton href={MAC_DOWNLOAD_PATH} label="download.mac" />
        <CopyCommand command={DESKTOP_INSTALL_COMMAND} compact />
      </div>
    ),
  },
  {
    id: "editor",
    title: "home.clientEditor",
    text: "home.clientEditorText",
    needs: "download.needsCli",
    link: { href: `${SITE_DOCS_URL}/guides/editor`, label: "home.clientsDocs" },
    Icon: CodeXml,
    Scene: EditorScene,
    Action: function EditorAction() {
      const { t } = useI18n();
      return (
        <div className={actions}>
          <DownloadButton href={SITE_VSCODE_URL} label="home.clientEditorAction" />
          <SectionLink href={SITE_OPENVSX_URL}>{t("home.clientEditorAlt")}</SectionLink>
        </div>
      );
    },
  },
  {
    id: "chrome",
    title: "home.clientChrome",
    text: "home.clientChromeText",
    needs: "download.needsCli",
    link: { href: `${SITE_DOCS_URL}/guides/browser-extension`, label: "home.clientsDocs" },
    Icon: Puzzle,
    Scene: ChromeScene,
    Action: function ChromeAction() {
      const { t } = useI18n();
      return (
        <div>
          <DownloadButton href={SITE_CHROME_URL} label="download.chrome" />
          <p className="mt-4 mb-2 text-sm text-foreground/70">{t("download.connect")}</p>
          <CopyCommand command="relic browser install" compact />
        </div>
      );
    },
  },
  {
    id: "web",
    title: "home.clientWeb",
    text: "home.clientWebText",
    needs: null,
    link: { href: `${SITE_DOCS_URL}/guides/web-vault`, label: "home.clientsDocs" },
    Icon: Globe,
    Scene: WebScene,
    Action: () => <DownloadButton href="/dashboard/projects" label="home.clientWebAction" />,
  },
];

/** Every way to use Relic in one place. Choosing a product swaps its install steps and preview. */
export function DownloadShowcase({ release }: { release?: { version: string; href: string } }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  const { Scene } = PRODUCTS[selected]!;

  // A link such as `/download#mac` opens the page on that product.
  useEffect(() => {
    const read = () => {
      const index = PRODUCTS.findIndex(({ id }) => `#${id}` === window.location.hash);
      if (index >= 0) setSelected(index);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const choose = (index: number) => {
    setSelected(index);
    window.history.replaceState(null, "", `#${PRODUCTS[index]!.id}`);
  };

  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabFromKey(event.key, selected, PRODUCTS.length);
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
    document.getElementById(`product-${PRODUCTS[next]!.id}`)?.focus();
  };

  return (
    <SectionWrapper label={t("download.nav")}>
      <div className="mx-auto w-full max-w-5xl">
        <div
          role="tablist"
          aria-label={t("download.everywhere")}
          className="grid gap-px border-b border-border bg-border sm:grid-cols-5"
        >
          {PRODUCTS.map(({ id, title, Icon }, index) => (
            <button
              key={id}
              id={`product-${id}`}
              type="button"
              role="tab"
              aria-selected={selected === index}
              aria-controls="download-panel"
              tabIndex={selected === index ? 0 : -1}
              onClick={() => choose(index)}
              onKeyDown={navigate}
              className="group relative min-w-0 bg-background text-start text-sm font-medium text-foreground/65 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:text-foreground"
            >
              {/* A link lands here and not on the button, which would take the focus. */}
              <span
                id={id}
                className={cn(
                  "flex h-full min-h-12 scroll-mt-24 gap-3 px-5 transition-colors group-hover:bg-muted/30 group-aria-selected:bg-muted/50 max-sm:items-center sm:flex-col sm:px-4 sm:py-4 lg:px-6",
                  // The first product lines up with the page title.
                  index === 0 && "sm:ps-8 lg:ps-12",
                )}
              >
                <Icon
                  aria-hidden="true"
                  className="size-[1.125rem] shrink-0 group-aria-selected:text-ink sm:size-5"
                />
                {t(title)}
              </span>
              {selected === index && (
                <span
                  aria-hidden="true"
                  className="absolute bg-electric-ink max-sm:inset-y-0 max-sm:start-0 max-sm:w-0.5 sm:inset-x-0 sm:top-0 sm:h-0.5"
                />
              )}
            </button>
          ))}
        </div>
        <div
          id="download-panel"
          role="tabpanel"
          aria-labelledby={`product-${PRODUCTS[selected]!.id}`}
        >
          {/* With room for it, the rows share one cell, so the preview stays in place. */}
          <div className="grid">
            {PRODUCTS.map(({ id, title, text, needs, link, Action }, index) => (
              <div
                key={id}
                inert={selected !== index}
                className={cn(
                  "col-start-1 row-start-1 grid min-w-0 gap-x-8 gap-y-5 px-5 py-6 sm:px-8 md:grid-cols-[minmax(0,1fr)_29rem] md:items-center lg:grid-cols-[2fr_3fr] lg:gap-x-12 lg:px-12",
                  selected !== index && "invisible max-md:hidden",
                )}
              >
                <div className="min-w-0">
                  <h2 className="sr-only">{t(title)}</h2>
                  <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
                    {t(text)}
                  </p>
                  {needs && (
                    <p className="mt-2 text-sm text-pretty text-foreground/60">{t(needs)}</p>
                  )}
                  <div className="mt-1">
                    {id === "cli" && release ? (
                      <SectionLink href={release.href}>
                        {t("download.release", { version: release.version })}
                      </SectionLink>
                    ) : (
                      <SectionLink href={link.href}>{t(link.label)}</SectionLink>
                    )}
                  </div>
                </div>
                <div className="min-w-0">
                  <Action />
                </div>
              </div>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="relative overflow-hidden border-t border-border px-4 py-6 sm:px-8 sm:py-8 lg:px-12"
          >
            <DotField />
            <div key={selected} className="relative h-[21rem] sm:h-[23rem]">
              <Scene />
            </div>
          </div>
          {selected === 0 && <Files />}
        </div>
      </div>
    </SectionWrapper>
  );
}

/** The CLI as an archive for each system. */
function Files() {
  const { t } = useI18n();
  return (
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
