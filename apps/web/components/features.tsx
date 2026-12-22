"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { AGENTS_PATH, SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const copy: Record<
  (typeof WORKFLOWS)[number]["command"],
  { title: MessageKey; description: MessageKey }
> = {
  relic: { title: "home.manage", description: "home.manageText" },
  "relic run": { title: "home.run", description: "home.runText" },
  "relic mcp": { title: "home.agent", description: "home.agentText" },
  "relic guard": { title: "home.guard", description: "home.guardText" },
  "relic push": { title: "home.push", description: "home.pushText" },
  "relic access": { title: "home.protect", description: "home.protectText" },
  "relic rotate": { title: "home.rotate", description: "home.rotateText" },
};

export function Features() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.features")} id="features">
      <div className="site-container py-12 sm:py-16">
        <h2 className="site-heading">{t("home.how")}</h2>
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {WORKFLOWS.map(({ command, docs }) => {
            const setup = command === "relic mcp";
            const text = copy[command];
            return (
              <li key={command}>
                <Link
                  href={setup ? AGENTS_PATH : `${SITE_DOCS_URL}${docs}`}
                  target={setup ? undefined : "_blank"}
                  rel={setup ? undefined : "noopener noreferrer"}
                  className={`group grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1.5 py-5 lg:grid-cols-[minmax(9.5rem,13rem)_minmax(0,1fr)_auto_auto] lg:items-center lg:gap-x-6 ${focusRing}`}
                >
                  <span className="min-w-0 font-medium text-pretty">{t(text.title)}</span>
                  <span className="col-span-2 min-w-0 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65 lg:col-span-1">
                    {t(text.description)}
                  </span>
                  <code
                    lang="en-US"
                    dir="ltr"
                    className="col-start-1 shrink-0 font-mono text-sm whitespace-nowrap text-foreground/75 transition-colors group-hover:text-foreground lg:col-start-auto lg:justify-self-end"
                  >
                    {command}
                  </code>
                  <ArrowUpRight
                    className="col-start-2 row-start-1 mt-1 size-4 shrink-0 text-foreground/50 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground lg:col-start-auto lg:row-start-auto lg:mt-0 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </SectionWrapper>
  );
}
