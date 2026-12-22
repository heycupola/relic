"use client";

import {
  ArrowUpRight,
  Bot,
  CloudUpload,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
} from "lucide-react";
import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { AGENTS_PATH, SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const icons = {
  relic: KeyRound,
  "relic run": SquareTerminal,
  "relic mcp": Bot,
  "relic guard": ShieldCheck,
  "relic push": CloudUpload,
  "relic access": LockKeyhole,
  "relic rotate": RefreshCw,
};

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
            const Icon = icons[command];
            const setup = command === "relic mcp";
            const text = copy[command];
            return (
              <li key={command}>
                <Link
                  href={setup ? AGENTS_PATH : `${SITE_DOCS_URL}${docs}`}
                  target={setup ? undefined : "_blank"}
                  rel={setup ? undefined : "noopener noreferrer"}
                  className={`group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-5 md:grid-cols-[12rem_1fr_8rem_auto] md:gap-6 ${focusRing}`}
                >
                  <span className="flex items-center gap-3 font-medium">
                    <Icon className="size-[18px] text-ink" strokeWidth={1.7} aria-hidden="true" />
                    {t(text.title)}
                  </span>
                  <span className="col-span-2 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65 md:col-span-1">
                    {t(text.description)}
                  </span>
                  <code
                    lang="en-US"
                    dir="ltr"
                    className="col-start-1 font-mono text-sm text-foreground/75 transition-colors group-hover:text-foreground md:col-start-auto md:text-end"
                  >
                    {command}
                  </code>
                  <ArrowUpRight
                    className="col-start-2 row-start-1 size-4 text-foreground/50 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground md:col-start-auto md:row-start-auto rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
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
