"use client";

import { type ComponentType, type KeyboardEvent, useId, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_OPENVSX_URL, SITE_RELEASES_URL, SITE_VSCODE_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { ChromeScene, EditorScene, MenuBarScene, TerminalScene, WebScene } from "./client-scenes";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

interface Client {
  title: MessageKey;
  description: MessageKey;
  links: readonly { href: string; label: MessageKey }[];
  Scene: ComponentType;
}

const CLIENTS: readonly Client[] = [
  {
    title: "home.clientCli",
    description: "home.clientCliText",
    links: [{ href: SITE_RELEASES_URL, label: "home.clientCliLink" }],
    Scene: TerminalScene,
  },
  {
    title: "home.clientEditor",
    description: "home.clientEditorText",
    links: [
      { href: SITE_VSCODE_URL, label: "home.clientEditorLink" },
      { href: SITE_OPENVSX_URL, label: "home.clientEditorAlt" },
    ],
    Scene: EditorScene,
  },
  {
    title: "home.clientWeb",
    description: "home.clientWebText",
    links: [{ href: `${SITE_DOCS_URL}/guides/web-vault`, label: "home.clientsDocs" }],
    Scene: WebScene,
  },
  {
    title: "home.clientChrome",
    description: "home.clientChromeText",
    links: [{ href: `${SITE_DOCS_URL}/guides/browser-extension`, label: "home.clientsDocs" }],
    Scene: ChromeScene,
  },
  {
    title: "home.clientDesktop",
    description: "home.clientDesktopText",
    links: [{ href: `${SITE_DOCS_URL}/guides/desktop-app`, label: "home.clientsDocs" }],
    Scene: MenuBarScene,
  },
];

export function Clients() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const { description, links, Scene } = CLIENTS[selected]!;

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
    setSelected(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <SectionWrapper id="clients" label={t("home.clients")} className="pt-28 lg:pt-44">
      <div className="site-container">
        <SectionHead
          title={t("home.clients")}
          lead={t("home.clientsLead")}
          aside={<ArrowLink href={SITE_DOCS_URL}>{t("home.clientsDocs")}</ArrowLink>}
        />
      </div>
      <div className="mt-10 px-2 sm:px-3 lg:mt-14">
        <div className="dark stage mx-auto max-w-[88rem] bg-[url(/seal-close.webp)] bg-cover bg-center">
          <div
            role="tablist"
            aria-label={t("home.clients")}
            className="scrollbar-none flex gap-1 overflow-x-auto bg-black/30 p-3 backdrop-blur-2xl sm:justify-center sm:p-4"
          >
            {CLIENTS.map(({ title }, index) => (
              <button
                key={title}
                id={`${id}-${index}`}
                type="button"
                role="tab"
                aria-selected={selected === index}
                aria-controls={`${id}-panel`}
                tabIndex={selected === index ? 0 : -1}
                onClick={() => setSelected(index)}
                onKeyDown={navigate}
                className="min-h-11 shrink-0 rounded-[0.625rem] px-4 text-[0.9375rem] text-foreground/65 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:bg-white/12 aria-selected:text-foreground aria-selected:shadow-[inset_0_1px_0_rgb(255_255_255/0.14)]"
              >
                {t(title)}
              </button>
            ))}
          </div>
          <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}`}>
            <div
              key={selected}
              className="site-enter mx-auto h-[27rem] max-w-[66rem] px-3 pt-6 sm:h-[34rem] sm:px-10 sm:py-12"
            >
              <Scene />
            </div>
            <div className="relative flex flex-col gap-x-10 gap-y-1 border-t border-white/[0.08] bg-[var(--brand-violet-950)]/85 px-5 py-6 backdrop-blur-2xl sm:px-10 md:flex-row md:items-center md:justify-between">
              <p className="max-w-2xl text-base leading-relaxed text-pretty text-foreground/85 max-md:min-h-[5rem] lg:text-lg">
                {t(description)}
              </p>
              <div className="flex shrink-0 gap-x-5">
                {links.map(({ href, label }) => (
                  <ArrowLink key={href} href={href}>
                    {t(label)}
                  </ArrowLink>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
