"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  AppWindowMac,
  CodeXml,
  Globe,
  type LucideIcon,
  Puzzle,
  SquareTerminal,
} from "lucide-react";
import { type ComponentType, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import {
  DOWNLOAD_PATH,
  SITE_CHROME_URL,
  SITE_DOCS_URL,
  SITE_OPENVSX_URL,
  SITE_RELEASES_URL,
  SITE_VSCODE_URL,
} from "@/lib/site";
import { primaryButton } from "@/lib/styles";
import { ChromeScene, EditorScene, MenuBarScene, TerminalScene, WebScene } from "./client-scenes";
import styles from "./clients.module.css";
import { DotField } from "./dots";
import { LocaleLink } from "./locale-link";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { tabFromKey } from "./tabs";

interface ClientLink {
  href: string;
  label: MessageKey;
}

const CLIENTS: {
  /** The client, as analytics names it. */
  id: string;
  title: MessageKey;
  text: MessageKey;
  action: ClientLink;
  link: ClientLink;
  Icon: LucideIcon;
  Scene: ComponentType;
}[] = [
  {
    id: "cli",
    title: "home.clientCli",
    text: "home.clientCliText",
    Icon: SquareTerminal,
    Scene: TerminalScene,
    action: { href: "#install", label: "home.clientCliAction" },
    link: { href: SITE_RELEASES_URL, label: "home.clientCliLink" },
  },
  {
    id: "editor",
    title: "home.clientEditor",
    text: "home.clientEditorText",
    Icon: CodeXml,
    Scene: EditorScene,
    action: { href: SITE_VSCODE_URL, label: "home.clientEditorAction" },
    link: { href: SITE_OPENVSX_URL, label: "home.clientEditorAlt" },
  },
  {
    id: "web",
    title: "home.clientWeb",
    text: "home.clientWebText",
    Icon: Globe,
    Scene: WebScene,
    action: { href: "/dashboard", label: "home.clientWebAction" },
    link: { href: `${SITE_DOCS_URL}/guides/web-vault`, label: "home.clientsDocs" },
  },
  {
    id: "chrome",
    title: "home.clientChrome",
    text: "home.clientChromeText",
    Icon: Puzzle,
    Scene: ChromeScene,
    action: { href: SITE_CHROME_URL, label: "download.chrome" },
    link: { href: `${SITE_DOCS_URL}/guides/browser-extension`, label: "home.clientsDocs" },
  },
  {
    id: "mac",
    title: "home.clientDesktop",
    text: "home.clientDesktopText",
    Icon: AppWindowMac,
    Scene: MenuBarScene,
    action: { href: `${DOWNLOAD_PATH}#mac`, label: "download.mac" },
    link: { href: `${SITE_DOCS_URL}/guides/desktop-app`, label: "home.clientsDocs" },
  },
];

export function Clients() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  // The scenes play in turn until someone picks one.
  const [chosen, setChosen] = useState(false);
  const [visible, setVisible] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const { Scene } = CLIENTS[selected]!;

  useEffect(() => {
    if (!stage.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry?.isIntersecting)),
      { threshold: 0.5 },
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  // On a narrow screen, keep the playing tab in sight without moving the page.
  useEffect(() => {
    const tab = document.getElementById(`${id}-${selected}`);
    const list = tab?.parentElement;
    if (!tab || !list) return;
    const offset = tab.getBoundingClientRect().left - list.getBoundingClientRect().left;
    list.scrollBy({ left: offset - (list.clientWidth - tab.offsetWidth) / 2, behavior: "smooth" });
  }, [id, selected]);

  const choose = (index: number) => {
    setChosen(true);
    setSelected(index);
  };

  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabFromKey(event.key, selected, CLIENTS.length);
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <SectionWrapper label={t("home.clients")} id="clients">
      <div className="site-container">
        <SectionHead title={t("home.clients")}>
          <SectionLink href={DOWNLOAD_PATH}>{t("download.all")}</SectionLink>
        </SectionHead>
      </div>
      <div
        ref={stage}
        className={cn("mx-auto w-full max-w-5xl", !chosen && visible && styles.playing)}
      >
        <div
          role="tablist"
          aria-label={t("home.clients")}
          className="scrollbar-none flex overflow-x-auto border-y border-border"
        >
          {CLIENTS.map(({ title, Icon }, index) => (
            <button
              key={title}
              id={`${id}-${index}`}
              type="button"
              role="tab"
              aria-selected={selected === index}
              aria-controls={`${id}-panel`}
              tabIndex={selected === index ? 0 : -1}
              onClick={() => choose(index)}
              onKeyDown={navigate}
              className={cn(
                "group relative flex min-h-14 flex-auto shrink-0 items-center gap-2.5 border-border px-5 text-start text-sm font-medium whitespace-nowrap text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:bg-muted/40 aria-selected:text-foreground",
                // The first tab lines up with the section heading.
                index === 0 ? "sm:ps-8 lg:ps-12" : "border-s",
              )}
            >
              {selected === index && (
                <span
                  aria-hidden="true"
                  onAnimationEnd={() => setSelected((index + 1) % CLIENTS.length)}
                  className={cn(styles.bar, "absolute inset-x-0 -top-px h-0.5 bg-electric-ink")}
                />
              )}
              <Icon aria-hidden="true" className="size-[1.125rem] group-aria-selected:text-ink" />
              {t(title)}
            </button>
          ))}
        </div>
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}`}>
          <div className="relative overflow-hidden px-4 py-6 sm:px-16 sm:py-14">
            <DotField />
            <div aria-hidden="true" key={selected} className="relative h-[23rem] sm:h-[25rem]">
              <Scene />
            </div>
          </div>
          {/* The rows share one cell, so the page keeps its height while the scenes change. */}
          <div className="grid border-t border-border">
            {CLIENTS.map(({ id: client, title, text, action, link }, index) => (
              <div
                key={title}
                className={cn(
                  "col-start-1 row-start-1 flex flex-col justify-between gap-x-10 gap-y-4 px-5 py-6 sm:px-8 md:flex-row md:items-center lg:px-12",
                  selected !== index && "invisible",
                )}
              >
                <p className="max-w-lg min-w-0 text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
                  {t(text)}
                </p>
                <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 md:flex-row-reverse">
                  <ActionLink {...action} client={client} />
                  <SectionLink href={link.href}>{t(link.label)}</SectionLink>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}

function ActionLink({ href, label, client }: ClientLink & { client: string }) {
  const { t } = useI18n();
  const className = `inline-flex min-h-11 items-center px-5 text-sm ${primaryButton}`;
  if (href.startsWith("/")) {
    return (
      <LocaleLink href={href} className={className}>
        {t(label)}
      </LocaleLink>
    );
  }
  if (href.startsWith("#")) {
    return (
      <a href={href} className={className}>
        {t(label)}
      </a>
    );
  }
  // A link that leaves the site goes to the store of an extension.
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackWebEvent("web_download_clicked", { app: client, place: "home" })}
      className={className}
    >
      {t(label)}
    </a>
  );
}
