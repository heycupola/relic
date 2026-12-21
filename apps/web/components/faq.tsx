import { ArrowUpRight, Plus } from "lucide-react";
import { SITE_FAQS, SITE_X_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

export function FAQ() {
  return (
    <SectionWrapper label="FAQ" id="faq">
      <div className="site-container grid gap-6 py-12 sm:py-16 md:grid-cols-[1fr_2fr] md:gap-10">
        <div className="flex items-center justify-between md:block">
          <h2 className="site-heading">FAQ</h2>
          <a
            href={SITE_X_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground md:mt-3 ${focusRing}`}
          >
            Ask us on X <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <div className="divide-y divide-border border-y border-border">
          {SITE_FAQS.map(({ question, answer }) => (
            <details key={question} name="faq" className="group">
              <summary
                className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 py-4 font-medium tracking-[-0.01em] transition-colors hover:text-foreground/70 [&::-webkit-details-marker]:hidden ${focusRing}`}
              >
                {question}
                <Plus
                  className="size-4 shrink-0 text-foreground/60 transition-transform group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <p className="site-enter pb-5 pe-6 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
                {answer}
              </p>
            </details>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}
