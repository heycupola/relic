"use client";

import { useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { ContentArt } from "./hero-art/content-art";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const FACTS = ["home.trustDevice", "home.trustServer", "home.trustSource"] as const;

export function Trust() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.trust")} id="trust">
      <div className="mx-auto grid w-full max-w-5xl md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="px-5 pt-12 pb-8 sm:px-8 sm:pt-16 lg:px-12">
          <SectionHead title={t("home.trust")} lead={t("home.trustLead")} />
          <ul className="mt-7 max-w-xl divide-y divide-border border-y border-border">
            {FACTS.map((fact) => (
              <li
                key={fact}
                className="py-3.5 text-[0.9375rem] leading-relaxed text-pretty text-foreground/80"
              >
                {t(fact)}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-x-5">
            <SectionLink href={`${SITE_DOCS_URL}/security/whitepaper`}>
              {t("home.trustPaper")}
            </SectionLink>
            <SectionLink href={SITE_GITHUB_URL}>{t("home.trustGithub")}</SectionLink>
          </div>
        </div>
        <div className="grid place-items-center max-md:row-start-1 max-md:justify-items-start max-md:px-5 max-md:pt-10 max-md:-mb-8 sm:max-md:px-8 md:pe-6 md:pt-6">
          <ContentArt artwork="safe" className="w-36 md:w-full" />
        </div>
      </div>
    </SectionWrapper>
  );
}
