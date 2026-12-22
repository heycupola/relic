"use client";

import type React from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { SectionWrapper } from "./section-wrapper";

export function LocalizedSection({
  labelId,
  id,
  children,
}: {
  labelId: MessageKey;
  id?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <SectionWrapper id={id} label={t(labelId)}>
      {children}
    </SectionWrapper>
  );
}
