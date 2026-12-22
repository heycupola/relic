"use client";

import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { InstallSection } from "./install-section";
import { RailSection } from "./section-wrapper";

interface ContentCtaProps {
  titleId: MessageKey;
  descriptionId: MessageKey;
}

export function ContentCta({ titleId, descriptionId }: ContentCtaProps) {
  const { t } = useI18n();

  return (
    <RailSection
      label={t("editorial.getStarted")}
      title={t(titleId)}
      lead={t(descriptionId)}
      aside={<ArrowLink href={SITE_DOCS_URL}>{t("common.readDocs")}</ArrowLink>}
    >
      <div className="site-cell flex h-full flex-col justify-center py-8 lg:py-12">
        <InstallSection />
      </div>
    </RailSection>
  );
}
