"use client";

import { Plus } from "lucide-react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { EXTRA_COLLABORATOR_PRICE_USD, PRO_COLLABORATORS_PER_PROJECT } from "@/lib/plans";
import { SITE_X_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { RailSection } from "./section-wrapper";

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
    <RailSection
      id="faq"
      label={t("home.faq")}
      aside={<ArrowLink href={SITE_X_URL}>{t("home.ask")}</ArrowLink>}
    >
      <div className="divide-y divide-border">
        {FAQS.map(({ question, answer }) => (
          <details key={question} name="faq" className="group">
            <summary
              className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 px-5 py-5 font-medium tracking-[-0.01em] transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:px-8 [&::-webkit-details-marker]:hidden`}
            >
              {t(question)}
              <Plus
                className="size-4 shrink-0 text-foreground/60 transition-transform group-open:rotate-45"
                aria-hidden="true"
              />
            </summary>
            <p className="site-enter max-w-2xl px-5 pb-6 sm:px-8 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
              {t(answer, {
                count: PRO_COLLABORATORS_PER_PROJECT,
                price: `$${EXTRA_COLLABORATOR_PRICE_USD}`,
              })}
            </p>
          </details>
        ))}
      </div>
    </RailSection>
  );
}
