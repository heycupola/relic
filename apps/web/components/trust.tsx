"use client";

import { ArrowUpRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const FACTS = ["home.trustDevice", "home.trustServer", "home.trustSource"] as const;

export function Trust() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.trust")} id="trust">
      <div className="site-container py-12 sm:py-16">
        <div className="max-w-xl">
          <h2 className="site-heading">{t("home.trust")}</h2>
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
            {t("home.trustLead")}
          </p>
        </div>
        <ul className="mt-8 divide-y divide-border border-y border-border">
          {FACTS.map((fact) => (
            <li
              key={fact}
              className="py-4 text-[0.9375rem] leading-relaxed text-pretty text-foreground/80"
            >
              {t(fact)}
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap gap-x-5">
          <a
            href={`${SITE_DOCS_URL}/security/whitepaper`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("home.trustPaper")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
          <a
            href={SITE_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("home.trustGithub")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </SectionWrapper>
  );
}
