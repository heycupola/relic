"use client";

import { cn } from "@repo/ui/lib/utils";
import { useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { AGENTS_PATH, SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { ArrowLink } from "./arrow-link";
import { RailSection } from "./section-wrapper";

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
    <pre
      lang="en-US"
      dir="ltr"
      className="font-mono text-[13px] leading-6 whitespace-pre-wrap wrap-anywhere"
    >
      {lines.map(([text, tone], index) => (
        <span
          key={index}
          className={cn(
            "site-enter block min-h-6",
            tone === "ink" && "text-ink",
            tone === "muted" && "text-foreground/60",
          )}
          style={{ animationDelay: `${index * 45}ms` }}
        >
          {text.startsWith("$ ") ? (
            <>
              <span className="text-ink select-none">$ </span>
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
  const [open, setOpen] = useState<Command | null>("relic run");
  const stage = open ?? "relic run";

  const details = (command: Command, docs: string) => (
    <>
      <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/70">
        {t(DEMOS[command].description)}
      </p>
      <ArrowLink href={command === "relic mcp" ? AGENTS_PATH : `${SITE_DOCS_URL}${docs}`}>
        {command === "relic mcp" ? t("home.agentsSetup") : t("common.docs")}
      </ArrowLink>
    </>
  );

  return (
    <RailSection id="features" label={t("home.features")} title={t("home.how")}>
      <div className="md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <ul className="divide-y divide-border md:border-e md:border-border">
          {WORKFLOWS.map(({ command, docs }) => {
            const selected = open === command;
            return (
              <li key={command}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={selected}
                    onClick={() => setOpen(selected ? null : command)}
                    className="group flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3.5 text-start transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-expanded:bg-muted/40 sm:px-8 md:px-6"
                  >
                    <span className="font-medium">{t(DEMOS[command].title)}</span>
                    <code
                      lang="en-US"
                      dir="ltr"
                      className="font-mono text-xs text-foreground/60 transition-colors group-hover:text-foreground group-aria-expanded:text-ink"
                    >
                      {command}
                    </code>
                  </button>
                </h3>
                {selected && (
                  <div className="site-enter bg-muted/40 px-5 pb-3 sm:px-8 md:px-6">
                    {details(command, docs)}
                    <div className="mt-2 mb-3 border border-border bg-background p-4 md:hidden">
                      <Transcript lines={DEMOS[command].lines} />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="hidden bg-muted/40 md:block">
          <div key={stage} className="sticky top-28 min-h-[27rem] p-8">
            <Transcript lines={DEMOS[stage].lines} />
          </div>
        </div>
      </div>
    </RailSection>
  );
}
