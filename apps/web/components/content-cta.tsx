"use client";

import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { InstallSection } from "./install-section";
import { SealMark } from "./seal-mark";
import { SectionWrapper } from "./section-wrapper";

interface ContentCtaProps {
  titleId: MessageKey;
  descriptionId: MessageKey;
}

export function ContentCta({ titleId, descriptionId }: ContentCtaProps) {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("editorial.getStarted")} className="px-2 pt-24 sm:px-3 lg:pt-32">
      <div className="dark stage group mx-auto max-w-[88rem]">
        <SealMark className="absolute -end-24 -bottom-40 -z-10 size-[24rem] text-[var(--violet-800)] lg:-end-16 lg:-bottom-64 lg:size-[40rem] lg:text-[var(--violet-600)]" />
        <div className="site-container py-14 sm:py-20 lg:py-24">
          <div className="site-display max-w-[16em]">
            <h2>{t(titleId)}</h2>
            <p className="text-foreground/60">{t(descriptionId)}</p>
          </div>
          <div className="mt-9 max-w-[40rem]">
            <InstallSection />
          </div>
          <div className="mt-4">
            <ArrowLink href={SITE_DOCS_URL}>{t("common.readDocs")}</ArrowLink>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
