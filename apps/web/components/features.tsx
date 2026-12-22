"use client";

import { cn } from "@repo/ui/lib/utils";
import { useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { AGENTS_PATH, SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { ArrowLink } from "./arrow-link";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { Window } from "./window";

type Command = (typeof WORKFLOWS)[number]["command"];
/** A `$` line is typed by you; the rest is what the command prints. */
type Line = readonly [text: string, tone?: "ink" | "muted"];

// Transcripts follow the output documented in apps/docs, so keep both in step.
const DEMOS: Record<Command, { title: MessageKey; description: MessageKey; lines: Line[] }> = {
  relic: {
    title: "home.manage",
    description: "home.manageText",
    lines: [
      ["$ relic secrets -e development"],
      ["development · 4 secrets"],
      [""],
      ["  DATABASE_URL         server", "ink"],
      ["  NEXT_PUBLIC_APP_URL  client", "ink"],
      ["  REDIS_URL            server", "ink"],
      ["  STRIPE_SECRET_KEY    server", "ink"],
    ],
  },
  "relic run": {
    title: "home.run",
    description: "home.runText",
    lines: [
      ['$ relic run -e development -- node -p "!!process.env.DATABASE_URL"'],
      ["true", "ink"],
      [""],
      ["$ ls .env"],
      ["ls: .env: No such file or directory", "muted"],
    ],
  },
  "relic mcp": {
    title: "home.agent",
    description: "home.agentText",
    lines: [
      ["$ claude mcp add --scope local relic -- relic mcp --mode check"],
      [""],
      ["check-keys  DATABASE_URL, REDIS_URL", "muted"],
      ['{ "ok": false, "checked": 2, "missing": ["REDIS_URL"] }', "ink"],
    ],
  },
  "relic guard": {
    title: "home.guard",
    description: "home.guardText",
    lines: [
      ['$ git commit -m "Add billing"'],
      [""],
      ["✗ relic guard  2 findings in 3 files (staged)", "ink"],
      [""],
      [".env.production"],
      ["  dotenv file  should not be committed", "muted"],
      [""],
      ["src/billing.ts:4:24"],
      ["  STRIPE_SECRET_KEY (production)  sk********", "muted"],
    ],
  },
  "relic push": {
    title: "home.push",
    description: "home.pushText",
    lines: [
      ["$ relic push -e production --target vercel --prune"],
      [""],
      ["Push plan → Vercel prj_8f2a (production)"],
      [""],
      ["  + STRIPE_WEBHOOK_SECRET", "ink"],
      ["  ~ DATABASE_URL", "ink"],
      ["  - LEGACY_API_TOKEN", "ink"],
      ["  = NEXT_PUBLIC_APP_URL", "muted"],
      [""],
      ["1 to add, 1 to update, 1 unchanged, 1 to remove"],
    ],
  },
  "relic access": {
    title: "home.protect",
    description: "home.protectText",
    lines: [
      ["$ relic access request -e production --all --duration 1h"],
      ["✔ Access request sent", "ink"],
      [""],
      ["Source    production", "muted"],
      ["Keys      all keys", "muted"],
      ["Duration  1h once approved", "muted"],
    ],
  },
  "relic rotate": {
    title: "home.rotate",
    description: "home.rotateText",
    lines: [
      ["$ relic rotate AWS_CREDENTIALS --provider aws -e production --aws-user-name app-user"],
      [""],
      [
        "✓ Stored AWS IAM access key AKIA…NEW as a new version of production/AWS_CREDENTIALS",
        "ink",
      ],
      ["✓ Revoked old AWS IAM access key AKIA…OLD", "ink"],
    ],
  },
};

function Transcript({ lines }: { lines: Line[] }) {
  return (
    <pre className="p-5 font-mono text-[13px] leading-7 whitespace-pre-wrap wrap-anywhere sm:p-8 lg:text-[0.9375rem] lg:leading-8">
      {lines.map(([text, tone], index) => (
        <span
          key={index}
          className={cn(
            "site-enter block min-h-7 text-white/90 lg:min-h-8",
            tone === "ink" && "text-[var(--brand-violet-300)]",
            tone === "muted" && "text-white/55",
          )}
          style={{ animationDelay: `${index * 45}ms` }}
        >
          {text.startsWith("$ ") ? (
            <>
              <span className="text-[var(--brand-violet-400)] select-none">$ </span>
              {text.slice(2)}
            </>
          ) : (
            text
          )}
        </span>
      ))}
    </pre>
  );
}

export function Features() {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Command>("relic run");

  return (
    <SectionWrapper id="features" label={t("home.features")} className="pt-28 lg:pt-44">
      <div className="site-container">
        <SectionHead title={t("home.how")} />
        <div className="mt-8 grid gap-x-14 lg:mt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
          <ul>
            {WORKFLOWS.map(({ command, docs }) => {
              const open = selected === command;
              return (
                <li key={command} className="border-t border-border first:border-t-0">
                  <h3>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setSelected(command)}
                      className="flex min-h-14 w-full items-baseline justify-between gap-4 rounded-md py-4 text-start font-display text-xl tracking-[-0.02em] text-foreground/65 transition-colors [font-stretch:108%] [font-weight:480] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground aria-expanded:text-foreground lg:text-2xl"
                    >
                      {t(DEMOS[command].title)}
                      <code
                        lang="en-US"
                        dir="ltr"
                        className={cn(
                          "shrink-0 font-mono text-xs tracking-normal transition-colors",
                          open ? "text-ink" : "text-foreground/60",
                        )}
                      >
                        {command}
                      </code>
                    </button>
                  </h3>
                  {open && (
                    <div className="site-enter pb-5">
                      <p className="max-w-md leading-relaxed text-pretty text-muted-foreground">
                        {t(DEMOS[command].description)}
                      </p>
                      <ArrowLink
                        href={command === "relic mcp" ? AGENTS_PATH : `${SITE_DOCS_URL}${docs}`}
                      >
                        {command === "relic mcp" ? t("home.agentsSetup") : t("common.docs")}
                      </ArrowLink>
                      <Window title="~/code/shop" className="mt-3 lg:hidden">
                        <Transcript lines={DEMOS[command].lines} />
                      </Window>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="hidden lg:block">
            <div className="dark stage stage-glow sticky top-24 grid min-h-[38rem] items-center px-10 py-14 xl:px-14">
              <Window title="~/code/shop" className="min-h-[24rem]">
                <Transcript key={selected} lines={DEMOS[selected].lines} />
              </Window>
            </div>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
