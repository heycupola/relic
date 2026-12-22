"use client";

import type React from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { SectionWrapper } from "./section-wrapper";

export function LocalizedSection({
  labelId,
  id,
  className,
  children,
}: {
  labelId: MessageKey;
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <SectionWrapper id={id} label={t(labelId)} className={className}>
      {children}
    </SectionWrapper>
  );
}
