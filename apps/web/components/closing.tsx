"use client";

import { ArrowRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { primaryButton } from "@/lib/styles";
import { InstallSection } from "./install-section";
import { SealMark } from "./seal-mark";
import { SectionWrapper } from "./section-wrapper";

export function Closing() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("common.install")} className="px-2 pt-28 sm:px-3 lg:pt-44">
      <div className="dark stage group mx-auto max-w-[88rem] [--stage:var(--violet-500)]">
        <SealMark
          tone="violet"
          className="absolute -end-40 top-1/2 -z-10 size-[44rem] -translate-y-1/2 max-lg:hidden"
        />
        <div className="site-container py-16 sm:py-24 lg:py-32">
          <h2 className="site-reveal font-display text-[clamp(2.25rem,5.6vw,4.75rem)] leading-[1.03] tracking-[-0.04em] text-balance [font-weight:480] md:max-w-[12em]">
            {t("home.headline")} <span className="text-foreground/70">{t("home.subhead")}</span>
          </h2>
          <div className="mt-10 max-w-[40rem]">
            <InstallSection />
          </div>
          <a
            href={SITE_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`group mt-6 inline-flex h-12 items-center gap-3 px-6 text-[0.9375rem] ${primaryButton}`}
          >
            {t("home.start")}
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
              aria-hidden="true"
            />
          </a>
        </div>
      </div>
    </SectionWrapper>
  );
}
