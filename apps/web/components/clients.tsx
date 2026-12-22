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
import { SITE_DOCS_URL, SITE_OPENVSX_URL, SITE_RELEASES_URL, SITE_VSCODE_URL } from "@/lib/site";
import { ChromeScene, EditorScene, MenuBarScene, TerminalScene, WebScene } from "./client-scenes";
import styles from "./clients.module.css";
import { DotField } from "./dots";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const CLIENTS: {
  title: MessageKey;
  /** Shown for a client that people cannot install yet. */
  note?: MessageKey;
  href: string;
  label: MessageKey;
  extraHref?: string;
  extraLabel?: MessageKey;
  Icon: LucideIcon;
  Scene: ComponentType;
}[] = [
  {
    title: "home.clientCli",
    Icon: SquareTerminal,
    Scene: TerminalScene,
    href: SITE_RELEASES_URL,
    label: "home.clientCliLink",
  },
  {
    title: "home.clientEditor",
    Icon: CodeXml,
    Scene: EditorScene,
    href: SITE_VSCODE_URL,
    label: "home.clientEditorLink",
    extraHref: SITE_OPENVSX_URL,
    extraLabel: "home.clientEditorAlt",
  },
  {
    title: "home.clientWeb",
    Icon: Globe,
    Scene: WebScene,
    href: `${SITE_DOCS_URL}/guides/web-vault`,
    label: "home.clientsDocs",
  },
  {
    title: "home.clientChrome",
    note: "home.clientChromeText",
    Icon: Puzzle,
    Scene: ChromeScene,
    href: `${SITE_DOCS_URL}/guides/browser-extension`,
    label: "home.clientsDocs",
  },
  {
    title: "home.clientDesktop",
    note: "home.clientDesktopText",
    Icon: AppWindowMac,
    Scene: MenuBarScene,
    href: `${SITE_DOCS_URL}/guides/desktop-app`,
    label: "home.clientsDocs",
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
    const last = CLIENTS.length - 1;
    const next = {
      ArrowRight: selected === last ? 0 : selected + 1,
      ArrowLeft: selected === 0 ? last : selected - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <SectionWrapper label={t("home.clients")} id="clients">
      <div className="site-container pt-12 pb-7 sm:pt-16">
        <SectionHead title={t("home.clients")}>
          <SectionLink href={SITE_DOCS_URL}>{t("home.clientsDocs")}</SectionLink>
        </SectionHead>
      </div>
      <div
        ref={stage}
        className={cn("mx-auto w-full max-w-5xl", !chosen && visible && styles.playing)}
      >
        <div
          role="tablist"
          aria-label={t("home.clients")}
          className="scrollbar-none flex overflow-x-auto border-y border-border lg:grid lg:grid-cols-5"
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
                "group relative flex min-h-14 shrink-0 items-center gap-2.5 border-border px-5 py-3 text-start text-sm font-medium text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:bg-muted/40 aria-selected:text-foreground lg:px-4",
                index > 0 && "border-s",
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
            {CLIENTS.map(({ title, note, href, label, extraHref, extraLabel }, index) => (
              <div
                key={title}
                className={cn(
                  "col-start-1 row-start-1 flex flex-wrap items-center justify-between gap-x-8 gap-y-1 px-5 py-3 sm:px-8 lg:px-12",
                  selected !== index && "invisible",
                )}
              >
                {note && (
                  <p className="max-w-xl min-w-0 text-sm leading-relaxed text-pretty text-foreground/65">
                    {t(note)}
                  </p>
                )}
                <div className="flex flex-wrap gap-x-5">
                  <SectionLink href={href}>{t(label)}</SectionLink>
                  {extraHref && extraLabel && (
                    <SectionLink href={extraHref}>{t(extraLabel)}</SectionLink>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
