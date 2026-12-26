"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { primaryButton } from "@/lib/styles";
import { type InstallPlace, Installer } from "./installer";
import { SectionWrapper } from "./section-wrapper";

interface ContentCtaProps {
  titleId: MessageKey;
  descriptionId: MessageKey;
  place: InstallPlace;
}

export function ContentCta({ titleId, descriptionId, place }: ContentCtaProps) {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("editorial.getStarted")} showStripes>
      <div className="site-container grid grid-cols-1 gap-6 py-12 sm:py-16 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] md:items-center md:gap-10">
        <div>
          <h2 className="site-heading text-balance">{t(titleId)}</h2>
          <p className="mt-2 max-w-md text-sm text-foreground/60 text-pretty sm:text-base">
            {t(descriptionId)}
          </p>
          <Link
            href={SITE_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm ${primaryButton}`}
          >
            {t("common.readDocs")}{" "}
            <ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
          </Link>
        </div>
        <Installer place={place} />
      </div>
    </SectionWrapper>
  );
}
