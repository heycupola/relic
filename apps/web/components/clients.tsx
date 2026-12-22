"use client";

import { cn } from "@repo/ui/lib/utils";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_OPENVSX_URL, SITE_RELEASES_URL, SITE_VSCODE_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { DotIcon, type DotIconName } from "./dot-icon";
import { RailSection } from "./section-wrapper";

const CLIENTS: {
  icon: DotIconName;
  title: MessageKey;
  description: MessageKey;
  href: string;
  label: MessageKey;
  extraHref?: string;
  extraLabel?: MessageKey;
}[] = [
  {
    icon: "terminal",
    title: "home.clientCli",
    description: "home.clientCliText",
    href: SITE_RELEASES_URL,
    label: "home.clientCliLink",
  },
  {
    icon: "editor",
    title: "home.clientEditor",
    description: "home.clientEditorText",
    href: SITE_VSCODE_URL,
    label: "home.clientEditorLink",
    extraHref: SITE_OPENVSX_URL,
    extraLabel: "home.clientEditorAlt",
  },
  {
    icon: "vault",
    title: "home.clientWeb",
    description: "home.clientWebText",
    href: `${SITE_DOCS_URL}/guides/web-vault`,
    label: "home.clientsDocs",
  },
  {
    icon: "extension",
    title: "home.clientChrome",
    description: "home.clientChromeText",
    href: `${SITE_DOCS_URL}/guides/browser-extension`,
    label: "home.clientsDocs",
  },
  {
    icon: "menubar",
    title: "home.clientDesktop",
    description: "home.clientDesktopText",
    href: `${SITE_DOCS_URL}/guides/desktop-app`,
    label: "home.clientsDocs",
  },
];

export function Clients() {
  const { t } = useI18n();

  return (
    <RailSection
      id="clients"
      label={t("home.clients")}
      lead={t("home.clientsLead")}
      aside={<ArrowLink href={SITE_DOCS_URL}>{t("home.clientsDocs")}</ArrowLink>}
    >
      <ul className="grid gap-px bg-border sm:grid-cols-2">
        {CLIENTS.map((client, index) => (
          <li
            key={client.title}
            className={cn(
              "group flex flex-col bg-background px-5 pt-7 pb-5 sm:px-8 sm:pt-8",
              index === 0 && "sm:col-span-2 sm:grid sm:grid-cols-2 sm:gap-x-px",
            )}
          >
            <DotIcon name={client.icon} className={index === 0 ? "sm:size-20" : undefined} />
            <div
              className={cn("flex flex-1 flex-col", index === 0 ? "max-sm:mt-6 sm:ps-8" : "mt-6")}
            >
              <h3 className="font-medium">{t(client.title)}</h3>
              <p className="mt-1.5 flex-1 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
                {t(client.description)}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-5">
                <ArrowLink href={client.href}>{t(client.label)}</ArrowLink>
                {client.extraHref && client.extraLabel && (
                  <ArrowLink href={client.extraHref}>{t(client.extraLabel)}</ArrowLink>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </RailSection>
  );
}
