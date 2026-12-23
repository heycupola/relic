"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { DotObject, type DotObjectName } from "./dots";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { WhoSees } from "./who-sees";

// `relic mcp` has a section of its own.
type Command = Exclude<(typeof WORKFLOWS)[number]["command"], "relic mcp">;

const OBJECTS: Record<
  Command,
  { title: MessageKey; description: MessageKey; object: DotObjectName; seconds: number }
> = {
  relic: { title: "home.manage", description: "home.manageText", object: "key", seconds: 12 },
  "relic run": { title: "home.run", description: "home.runText", object: "terminal", seconds: 9 },
  "relic guard": {
    title: "home.guard",
    description: "home.guardText",
    object: "shield",
    seconds: 10,
  },
  "relic push": { title: "home.push", description: "home.pushText", object: "cloud", seconds: 8 },
  "relic access": {
    title: "home.protect",
    description: "home.protectText",
    object: "padlock",
    seconds: 9,
  },
  "relic rotate": {
    title: "home.rotate",
    description: "home.rotateText",
    object: "rotate",
    seconds: 9,
  },
};

export function HowItWorks() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.how")} id="how">
      <div className="mx-auto grid w-full max-w-5xl md:grid-cols-[1fr_2fr]">
        <SectionHead
          title={t("home.how")}
          lead={t("home.seesLead")}
          className="content-start px-5 sm:px-8 md:pe-6 lg:ps-12"
        />
        <WhoSees />
      </div>
    </SectionWrapper>
  );
}

export function Features() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.features")} id="features">
      <div className="site-container">
        <SectionHead title={t("home.features")}>
          <SectionLink href={SITE_DOCS_URL}>{t("home.clientsDocs")}</SectionLink>
        </SectionHead>
      </div>
      <ul className="mx-auto grid w-full max-w-5xl border-t border-border sm:grid-cols-2 md:grid-cols-3">
        {WORKFLOWS.filter((workflow) => workflow.command !== "relic mcp").map(
          ({ command, docs }, index) => {
            const { title, description, object, seconds } = OBJECTS[command as Command];
            return (
              <li
                key={command}
                className={cn(
                  "min-w-0 border-border",
                  index > 0 && "max-sm:border-t",
                  index > 1 && "sm:max-md:border-t",
                  index > 2 && "md:border-t",
                  index % 2 === 1 && "sm:max-md:border-s",
                  index % 3 !== 0 && "md:border-s",
                )}
              >
                <a
                  href={`${SITE_DOCS_URL}${docs}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    "group flex h-full gap-5 px-5 py-6 transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground sm:flex-col sm:gap-4 sm:px-8 sm:py-7",
                    // The first column lines up with the section heading.
                    index % 3 === 0 && "lg:ps-12",
                    index % 3 === 2 && "lg:pe-12",
                  )}
                >
                  {/* The drawing has air around it, so pull it back to the text edge. */}
                  <DotObject
                    name={object}
                    seconds={seconds}
                    className="-ms-2 size-20 shrink-0 transition-transform duration-500 ease-out group-hover:-translate-y-1 motion-reduce:transition-none sm:-ms-4 sm:size-30"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-start justify-between gap-3 font-medium">
                      {t(title)}
                      <ArrowUpRight
                        className="mt-1 size-4 shrink-0 text-foreground/50 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                    <span className="mt-1 text-sm leading-relaxed text-pretty text-foreground/65">
                      {t(description)}
                    </span>
                    <code
                      lang="en-US"
                      dir="ltr"
                      className="mt-auto pt-3 font-mono text-xs text-ink rtl:text-end"
                    >
                      {command}
                    </code>
                  </span>
                </a>
              </li>
            );
          },
        )}
      </ul>
    </SectionWrapper>
  );
}
