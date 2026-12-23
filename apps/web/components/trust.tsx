"use client";

import { Eye, LockKeyhole, type LucideIcon, Minus } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { secondaryButton } from "@/lib/styles";
import { ContentArt } from "./hero-art/content-art";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

type State = "encrypted" | "never" | "visible";

const STATES: Record<State, { label: MessageKey; Icon: LucideIcon; className: string }> = {
  encrypted: { label: "home.stateEncrypted", Icon: LockKeyhole, className: "text-ink" },
  never: { label: "home.stateNever", Icon: Minus, className: "text-foreground/60" },
  visible: { label: "home.stateVisible", Icon: Eye, className: "text-foreground" },
};

// From "What the server stores" in the security docs.
const RECORDS: { name: MessageKey; state: State }[] = [
  { name: "home.storedValues", state: "encrypted" },
  { name: "home.storedKeys", state: "encrypted" },
  { name: "home.storedPassword", state: "never" },
  { name: "home.storedNames", state: "visible" },
];

// From the threat model and SECURITY.md.
const LIMITS: MessageKey[] = ["home.limitCommand", "home.limitPassword", "home.limitAudit"];

export function Trust() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.trust")} id="security">
      <div className="mx-auto grid w-full max-w-5xl md:grid-cols-[1fr_2fr]">
        <div className="grid place-items-center border-border max-md:hidden md:border-e">
          <ContentArt artwork="safe" className="w-full max-w-72" />
        </div>
        <div className="flex min-w-0 flex-col">
          <SectionHead
            title={t("home.trust")}
            lead={t("home.trustLead")}
            className="px-5 sm:px-8"
          />
          <dl className="divide-y divide-border border-y border-border">
            {RECORDS.map(({ name, state }) => {
              const { label, Icon, className } = STATES[state];
              return (
                <div
                  key={name}
                  className="flex min-h-14 items-center justify-between gap-x-6 px-5 py-3 text-[0.9375rem] sm:px-8 lg:pe-12"
                >
                  <dt className="min-w-0">{t(name)}</dt>
                  <dd className={`flex items-center gap-2 text-end text-sm ${className}`}>
                    {t(label)}
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                  </dd>
                </div>
              );
            })}
          </dl>
          <div className="px-5 pt-6 sm:px-8 lg:pe-12">
            <h3 className="font-medium">{t("home.limits")}</h3>
            <ul className="mt-3 space-y-2.5 text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
              {LIMITS.map((limit) => (
                <li key={limit} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-[0.6em] size-1.5 shrink-0 bg-electric-ink"
                  />
                  {t(limit)}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-6 sm:px-8">
            <a
              href={`${SITE_DOCS_URL}/security/whitepaper`}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex min-h-11 items-center px-5 text-sm font-medium ${secondaryButton}`}
            >
              {t("home.trustPaper")}
            </a>
            <SectionLink href={`${SITE_DOCS_URL}/security/threat-model`}>
              {t("home.trustThreats")}
            </SectionLink>
            <SectionLink href={SITE_GITHUB_URL}>{t("home.trustGithub")}</SectionLink>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
