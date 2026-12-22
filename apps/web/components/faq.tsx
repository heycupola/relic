"use client";

import { Plus } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { EXTRA_COLLABORATOR_PRICE_USD, PRO_COLLABORATORS_PER_PROJECT } from "@/lib/plans";
import { SITE_X_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { ArrowLink } from "./arrow-link";
import { SectionHead } from "./section-head";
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
    <SectionWrapper id="faq" label={t("home.faq")} className="pt-28 lg:pt-44">
      <div className="site-container grid gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <SectionHead title={t("home.faq")} />
          <ArrowLink href={SITE_X_URL} className="mt-2">
            {t("home.ask")}
          </ArrowLink>
        </div>
        <div>
          {FAQS.map(({ question, answer }) => (
            <details key={question} name="faq" className="group border-t border-border">
              <summary
                className={`flex min-h-14 cursor-pointer list-none items-center justify-between gap-6 rounded-md py-5 text-lg tracking-[-0.015em] transition-colors hover:text-ink lg:text-xl ${focusRing} [&::-webkit-details-marker]:hidden`}
              >
                {t(question)}
                <Plus
                  className="size-5 shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <p className="site-enter max-w-2xl pb-7 leading-relaxed text-pretty text-muted-foreground">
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
