"use client";

import { ArrowUpRight, Plus } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { EXTRA_COLLABORATOR_PRICE_USD, PRO_COLLABORATORS_PER_PROJECT } from "@/lib/plans";
import { SITE_X_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const FAQS: { question: MessageKey; answer: MessageKey }[] = [
  { question: "home.readQuestion", answer: "home.readAnswer" },
  { question: "home.agentQuestion", answer: "home.agentAnswer" },
  { question: "home.installQuestion", answer: "home.installAnswer" },
  { question: "home.openQuestion", answer: "home.openAnswer" },
  { question: "home.envQuestion", answer: "home.envAnswer" },
  { question: "home.importQuestion", answer: "home.importAnswer" },
  { question: "home.teamQuestion", answer: "home.teamAnswer" },
  { question: "home.ciQuestion", answer: "home.ciAnswer" },
  { question: "home.osQuestion", answer: "home.osAnswer" },
];

export function FAQ() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.faq")} id="faq">
      <div className="site-container grid gap-6 py-12 sm:py-16 md:grid-cols-[1fr_2fr] md:gap-10">
        <div className="flex items-center justify-between md:block">
          <h2 className="site-heading">{t("home.faq")}</h2>
          <a
            href={SITE_X_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground md:mt-3 ${focusRing}`}
          >
            {t("home.ask")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <div className="divide-y divide-border border-y border-border">
          {FAQS.map(({ question, answer }) => (
            <details key={question} name="faq" className="group">
              <summary
                className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 py-4 font-medium tracking-[-0.01em] transition-colors hover:text-foreground/70 [&::-webkit-details-marker]:hidden ${focusRing}`}
              >
                {t(question)}
                <Plus
                  className="size-4 shrink-0 text-foreground/60 transition-transform group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <p className="site-enter pb-5 pe-6 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
                {t(answer, {
                  count: PRO_COLLABORATORS_PER_PROJECT,
                  price: `$${EXTRA_COLLABORATOR_PRICE_USD}`,
                })}
              </p>
            </details>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}
