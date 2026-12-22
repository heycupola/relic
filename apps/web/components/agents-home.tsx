"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { AGENTS_PATH } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const MODES: {
  title: MessageKey;
  description: MessageKey;
  command: string;
}[] = [
  {
    title: "home.agentsCheck",
    description: "home.agentsCheckText",
    command: "relic mcp --mode check",
  },
  {
    title: "home.agentsReview",
    description: "home.agentsReviewText",
    command: "relic mcp --mode review",
  },
];

export function AgentsHome() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.agents")} id="agents">
      <div className="site-container py-12 sm:py-16">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-xl">
            <h2 className="site-heading">{t("home.agents")}</h2>
            <p className="mt-3 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
              {t("home.agentsLead")}
            </p>
          </div>
          <Link
            href={AGENTS_PATH}
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("home.agentsSetup")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <ul className="mt-8 divide-y divide-border border-y border-border">
          {MODES.map(({ title, description, command }) => (
            <li
              key={command}
              className="grid gap-2 py-5 lg:grid-cols-[minmax(9.5rem,13rem)_minmax(0,1fr)_auto] lg:items-center lg:gap-6"
            >
              <p className="font-medium">{t(title)}</p>
              <p className="min-w-0 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
                {t(description)}
              </p>
              <code
                lang="en-US"
                dir="ltr"
                className="shrink-0 font-mono text-sm whitespace-nowrap text-foreground/75 lg:justify-self-end"
              >
                {command}
              </code>
            </li>
          ))}
        </ul>
        <p className="mt-5 max-w-2xl text-sm leading-relaxed text-pretty text-foreground/60">
          {t("home.agentsNote")}
        </p>
      </div>
    </SectionWrapper>
  );
}
