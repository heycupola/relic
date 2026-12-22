"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { DotObject, type DotObjectName } from "./dots";
import { SectionWrapper } from "./section-wrapper";
import { WhoSees } from "./who-sees";

// `relic mcp` has a section of its own.
type Command = Exclude<(typeof WORKFLOWS)[number]["command"], "relic mcp">;

const OBJECTS: Record<Command, { title: MessageKey; object: DotObjectName; seconds: number }> = {
  relic: { title: "home.manage", object: "key", seconds: 12 },
  "relic run": { title: "home.run", object: "keycap", seconds: 6 },
  "relic guard": { title: "home.guard", object: "shield", seconds: 10 },
  "relic push": { title: "home.push", object: "cloud", seconds: 8 },
  "relic access": { title: "home.protect", object: "padlock", seconds: 9 },
  "relic rotate": { title: "home.rotate", object: "rotate", seconds: 9 },
};

export function Features() {
  const { t } = useI18n();

  return (
    <SectionWrapper label={t("home.features")} id="features">
      <h2 className="site-container site-heading pt-12 pb-7 sm:pt-16">{t("home.how")}</h2>
      <WhoSees />
      <ul className="mx-auto grid w-full max-w-5xl grid-cols-2 border-t border-border md:grid-cols-3">
        {WORKFLOWS.filter((workflow) => workflow.command !== "relic mcp").map(
          ({ command, docs }, index) => {
            const { title, object, seconds } = OBJECTS[command as Command];
            // The first column lines up with the section heading.
            const inset = cn("px-4 sm:px-8", index % 3 === 0 && "lg:ps-12");
            return (
              <li
                key={command}
                className={cn(
                  "min-w-0 border-border",
                  index > 1 && "max-md:border-t",
                  index > 2 && "md:border-t",
                  index % 2 === 1 && "max-md:border-s",
                  index % 3 !== 0 && "md:border-s",
                )}
              >
                <a
                  href={`${SITE_DOCS_URL}${docs}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex h-full flex-col transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground"
                >
                  <DotObject
                    name={object}
                    seconds={seconds}
                    className="mx-auto mt-4 w-full max-w-64 transition-transform duration-500 ease-out group-hover:-translate-y-1.5 motion-reduce:transition-none sm:mt-6"
                  />
                  <span
                    className={cn(
                      "mt-auto flex items-start justify-between gap-3 pt-2 font-medium max-sm:text-sm",
                      inset,
                    )}
                  >
                    {t(title)}
                    <ArrowUpRight
                      className="mt-0.5 size-4 shrink-0 text-foreground/50 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                  <span className={cn("pt-1 pb-5 font-mono text-xs text-ink sm:pb-7", inset)}>
                    <code lang="en-US" dir="ltr">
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
