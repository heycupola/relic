"use client";

import { ArrowUpRight } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_OPENVSX_URL, SITE_RELEASES_URL, SITE_VSCODE_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const CLIENTS: {
  title: MessageKey;
  description: MessageKey;
  href: string;
  label: MessageKey;
  extraHref?: string;
  extraLabel?: MessageKey;
}[] = [
  {
    title: "home.clientCli",
    description: "home.clientCliText",
    href: SITE_RELEASES_URL,
    label: "home.clientCliLink",
  },
  {
    title: "home.clientEditor",
    description: "home.clientEditorText",
    href: SITE_VSCODE_URL,
    label: "home.clientEditorLink",
    extraHref: SITE_OPENVSX_URL,
    extraLabel: "home.clientEditorAlt",
  },
  {
    title: "home.clientWeb",
    description: "home.clientWebText",
    href: `${SITE_DOCS_URL}/guides/web-vault`,
    label: "home.clientsDocs",
  },
  {
    title: "home.clientChrome",
    description: "home.clientChromeText",
    href: `${SITE_DOCS_URL}/guides/browser-extension`,
    label: "home.clientsDocs",
  },
  {
    title: "home.clientDesktop",
    description: "home.clientDesktopText",
    href: `${SITE_DOCS_URL}/guides/desktop-app`,
    label: "home.clientsDocs",
  },
];

export function Clients() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.clients")} id="clients">
      <div className="site-container py-12 sm:py-16">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-xl">
            <h2 className="site-heading">{t("home.clients")}</h2>
            <p className="mt-3 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
              {t("home.clientsLead")}
            </p>
          </div>
          <a
            href={SITE_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("home.clientsDocs")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <ul className="mt-8 divide-y divide-border border-y border-border">
          {CLIENTS.map((client) => (
            <li
              key={client.title}
              className="grid gap-3 py-5 lg:grid-cols-[minmax(9.5rem,13rem)_minmax(0,1fr)_auto] lg:items-center lg:gap-6"
            >
              <p className="font-medium">{t(client.title)}</p>
              <p className="min-w-0 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
                {t(client.description)}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 lg:justify-end">
                <a
                  href={client.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 transition-colors hover:text-foreground ${focusRing}`}
                >
                  {t(client.label)} <ArrowUpRight className="size-4" aria-hidden="true" />
                </a>
                {client.extraHref && client.extraLabel && (
                  <a
                    href={client.extraHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 transition-colors hover:text-foreground ${focusRing}`}
                  >
                    {t(client.extraLabel)} <ArrowUpRight className="size-4" aria-hidden="true" />
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </SectionWrapper>
  );
}
