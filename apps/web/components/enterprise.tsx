"use client";

import { ArrowUpRight } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { ENTERPRISE_FORM_URL, SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { primaryButton } from "@/lib/styles";
import { DotObject, type DotObjectName } from "./dots";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const DEPLOYMENTS: {
  title: MessageKey;
  text: MessageKey;
  object: DotObjectName;
  seconds: number;
}[] = [
  {
    title: "enterprise.dedicated",
    text: "enterprise.dedicatedText",
    object: "padlock",
    seconds: 9,
  },
  { title: "enterprise.cloud", text: "enterprise.cloudText", object: "cloud", seconds: 8 },
  { title: "enterprise.servers", text: "enterprise.serversText", object: "terminal", seconds: 10 },
];

// Each answer links to the page that backs it up.
const QUESTIONS: { question: MessageKey; answer: MessageKey; href: string }[] = [
  {
    question: "enterprise.values",
    answer: "enterprise.valuesText",
    href: `${SITE_DOCS_URL}/security/whitepaper`,
  },
  {
    question: "enterprise.identity",
    answer: "enterprise.identityText",
    href: `${SITE_DOCS_URL}/guides/sso-scim`,
  },
  {
    question: "enterprise.production",
    answer: "enterprise.productionText",
    href: `${SITE_DOCS_URL}/guides/protected-environments`,
  },
  {
    question: "enterprise.audit",
    answer: "enterprise.auditText",
    href: `${SITE_DOCS_URL}/configuration/audit-logs`,
  },
  { question: "enterprise.source", answer: "enterprise.sourceText", href: SITE_GITHUB_URL },
];

const STEPS: { title: MessageKey; text: MessageKey }[] = [
  { title: "enterprise.share", text: "enterprise.shareText" },
  { title: "enterprise.agree", text: "enterprise.agreeText" },
  { title: "enterprise.move", text: "enterprise.moveText" },
];

export function EnterpriseFormLink() {
  const { t } = useI18n();
  return (
    <a
      href={ENTERPRISE_FORM_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-11 items-center gap-2 px-5 text-sm ${primaryButton}`}
    >
      {t("enterprise.contact")}
      <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
    </a>
  );
}

export function EnterpriseDeployments() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("enterprise.deploy")} id="deployment">
      <div className="site-container">
        <SectionHead title={t("enterprise.deploy")} lead={t("enterprise.deployLead")} />
      </div>
      <ul className="mx-auto grid w-full max-w-5xl divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
        {DEPLOYMENTS.map(({ title, text, object, seconds }) => (
          <li
            key={title}
            className="flex min-w-0 gap-5 px-5 py-6 sm:px-8 sm:py-7 md:flex-col md:gap-4 lg:first:ps-12 lg:last:pe-12"
          >
            <DotObject
              name={object}
              seconds={seconds}
              className="-ms-2 size-20 shrink-0 md:-ms-4 md:size-30"
            />
            <div className="min-w-0">
              <h3 className="font-medium">{t(title)}</h3>
              <p className="mt-1 text-sm leading-relaxed text-pretty text-foreground/65">
                {t(text)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </SectionWrapper>
  );
}

export function EnterpriseSecurity() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("enterprise.security")} id="security">
      <div className="site-container">
        <SectionHead title={t("enterprise.security")} />
      </div>
      <ul className="mx-auto w-full max-w-5xl divide-y divide-border border-t border-border">
        {QUESTIONS.map(({ question, answer, href }) => (
          <li key={question}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="group grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-1 px-5 py-5 transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:px-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_auto] md:gap-x-12 lg:px-12"
            >
              <h3 className="font-medium text-balance">{t(question)}</h3>
              <p className="col-start-1 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70 md:col-start-2">
                {t(answer)}
              </p>
              <ArrowUpRight
                className="col-start-2 row-start-1 mt-1 size-4 text-foreground/50 transition-colors group-hover:text-foreground md:col-start-3 rtl:-scale-x-100"
                aria-hidden="true"
              />
            </a>
          </li>
        ))}
      </ul>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-8 border-t border-border px-5 py-3 text-sm text-foreground/65 sm:px-8 lg:px-12">
        <p>{t("home.limitAudit")}</p>
        <SectionLink href={`${SITE_DOCS_URL}/security/threat-model`}>
          {t("home.trustThreats")}
        </SectionLink>
      </div>
    </SectionWrapper>
  );
}

export function EnterpriseSteps() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("home.how")} id="how">
      <div className="site-container">
        <SectionHead title={t("home.how")} />
      </div>
      <ol className="mx-auto grid w-full max-w-5xl divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
        {STEPS.map(({ title, text }, index) => (
          <li
            key={title}
            className="flex min-w-0 gap-4 px-5 py-6 sm:px-8 sm:py-7 lg:first:ps-12 lg:last:pe-12"
          >
            <span aria-hidden="true" className="font-mono text-sm leading-6 text-ink">
              {index + 1}
            </span>
            <div className="min-w-0">
              <h3 className="font-medium">{t(title)}</h3>
              <p className="mt-1 text-sm leading-relaxed text-pretty text-foreground/65">
                {t(text)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </SectionWrapper>
  );
}

export function EnterpriseContact() {
  const { t } = useI18n();
  return (
    <SectionWrapper label={t("enterprise.ready")} id="contact" showStripes>
      <div className="site-container flex flex-wrap items-center justify-between gap-x-10 gap-y-6 py-12 sm:py-16">
        <div className="max-w-xl">
          <h2 className="site-heading text-balance">{t("enterprise.ready")}</h2>
          <p className="mt-2 text-pretty text-foreground/65">{t("enterprise.readyText")}</p>
        </div>
        <EnterpriseFormLink />
      </div>
    </SectionWrapper>
  );
}
