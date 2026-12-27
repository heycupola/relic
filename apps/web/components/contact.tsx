"use client";

import { ArrowUpRight } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import {
  ENTERPRISE_FORM_URL,
  SECURITY_EMAIL,
  SECURITY_POLICY_URL,
  SUPPORT_EMAIL,
} from "@/lib/site";
import { SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const CHANNELS: { title: MessageKey; text: MessageKey; email?: string }[] = [
  { title: "contact.sales", text: "contact.salesText" },
  { title: "common.support", text: "contact.supportText", email: SUPPORT_EMAIL },
  { title: "contact.security", text: "contact.securityText", email: SECURITY_EMAIL },
];

export function ContactChannels() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("contact.title")}>
      <ul className="mx-auto w-full max-w-5xl divide-y divide-border">
        {CHANNELS.map(({ title, text, email }) => (
          <li key={title}>
            <a
              href={email ? `mailto:${email}` : ENTERPRISE_FORM_URL}
              target={email ? undefined : "_blank"}
              rel={email ? undefined : "noopener noreferrer"}
              className="group grid gap-x-12 gap-y-1 px-5 py-6 transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:px-8 md:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)_minmax(0,1.3fr)] lg:px-12"
            >
              <h2 className="font-medium">{t(title)}</h2>
              <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
                {t(text)}
              </p>
              <span className="mt-2 flex items-start justify-between gap-3 text-[0.9375rem] font-medium md:mt-0">
                {email ? <bdi dir="ltr">{email}</bdi> : t("contact.form")}
                <ArrowUpRight
                  className="mt-1 size-4 shrink-0 text-foreground/50 transition-colors group-hover:text-foreground rtl:-scale-x-100"
                  aria-hidden="true"
                />
              </span>
            </a>
          </li>
        ))}
      </ul>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-8 border-t border-border px-5 py-3 text-sm text-foreground/65 sm:px-8 lg:px-12">
        <p>{t("contact.expect")}</p>
        <SectionLink href={SECURITY_POLICY_URL}>{t("contact.policy")}</SectionLink>
      </div>
    </SectionWrapper>
  );
}
