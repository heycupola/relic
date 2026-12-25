"use client";

import { Plus } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  GRACE_PERIOD_DAYS,
  PRO_COLLABORATORS_PER_PROJECT,
  TEAM_PRICE_PER_PERSON_USD,
} from "@/lib/plans";
import { COMPARISON_PATH, ENTERPRISE_PATH, SITE_X_URL } from "@/lib/site";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const FAQS: {
  question: MessageKey;
  answer: MessageKey;
  /** The page that says more than the answer has room for. */
  more?: { href: string; label: MessageKey };
}[] = [
  { question: "home.readQuestion", answer: "home.readAnswer" },
  { question: "home.agentQuestion", answer: "home.agentAnswer" },
  { question: "home.installQuestion", answer: "home.installAnswer" },
  { question: "home.openQuestion", answer: "home.openAnswer" },
  {
    question: "home.hostQuestion",
    answer: "home.hostAnswer",
    more: { href: ENTERPRISE_PATH, label: "common.enterprise" },
  },
  { question: "home.envQuestion", answer: "home.envAnswer" },
  { question: "home.importQuestion", answer: "home.importAnswer" },
  {
    question: "home.compareQuestion",
    answer: "home.compareAnswer",
    more: { href: COMPARISON_PATH, label: "home.compareMore" },
  },
  { question: "home.teamQuestion", answer: "home.teamAnswer" },
  { question: "home.cancelQuestion", answer: "home.cancelAnswer" },
  { question: "home.ciQuestion", answer: "home.ciAnswer" },
  { question: "home.osQuestion", answer: "home.osAnswer" },
];

export function FAQ() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.faq")} id="faq">
      <div className="mx-auto grid w-full max-w-5xl md:grid-cols-[1fr_2fr]">
        <SectionHead
          title={t("home.faq")}
          className="content-start px-5 sm:px-8 max-md:py-5 md:flex-col md:items-start md:justify-start lg:ps-12"
        >
          <SectionLink href={SITE_X_URL}>{t("home.ask")}</SectionLink>
        </SectionHead>
        <div className="divide-y divide-border border-border max-md:border-t md:border-s">
          {FAQS.map(({ question, answer, more }) => (
            <details key={question} name="faq" className="group">
              <summary
                className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 px-5 py-4 font-medium sm:px-8 lg:pe-12 tracking-[-0.01em] transition-colors hover:bg-muted/30 [&::-webkit-details-marker]:hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground`}
              >
                {t(question)}
                <Plus
                  className="size-4 shrink-0 text-foreground/60 transition-transform group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <div className="site-enter px-5 pb-5 sm:ps-8 sm:pe-16">
                <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
                  {t(answer, {
                    count: PRO_COLLABORATORS_PER_PROJECT,
                    price: `$${TEAM_PRICE_PER_PERSON_USD}`,
                    days: GRACE_PERIOD_DAYS,
                  })}
                </p>
                {more && (
                  // The link is as tall as a finger needs, so it takes some of the space below it.
                  <div className="-mb-3 pt-1">
                    <SectionLink href={more.href}>{t(more.label)}</SectionLink>
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}
