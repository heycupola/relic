"use client";

import { cn } from "@repo/ui/lib/utils";
import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { AGENTS_PATH } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { Window } from "./window";

type Decision = "pending" | "allowed" | "denied";

const REQUEST = [
  ["Working directory", '"/Users/ada/code/shop"'],
  ["Environment", '"development"'],
  ["Env-dump check", "on"],
  ["Timeout", "120s"],
] as const;

const dialogButton =
  "h-9 rounded-lg px-3.5 text-[13px] font-medium shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.4)] transition-[background-color,translate] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white pointer-coarse:h-11";

/** The approval dialog of the macOS app, wired to the transcript the agent gets back. */
export function AgentScene() {
  const { t } = useI18n();
  const [decision, setDecision] = useState<Decision>("pending");

  return (
    <SectionWrapper id="agents" label={t("home.agent")} className="pt-28 lg:pt-44">
      <div className="site-container">
        <SectionHead
          title={t("home.agent")}
          lead={t("home.agentText")}
          aside={<ArrowLink href={AGENTS_PATH}>{t("home.agentsSetup")}</ArrowLink>}
        />
      </div>
      <div className="mt-10 px-2 sm:px-3 lg:mt-14">
        <div className="dark stage stage-glow mx-auto grid max-w-[88rem] gap-6 px-3 py-6 sm:p-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:gap-0 lg:px-16 lg:py-20">
          <Window title="claude — shop" className="lg:-me-24 lg:h-[31rem]">
            <div className="flex-1 space-y-5 p-5 font-mono text-[13px] leading-6 sm:p-7 lg:pe-32">
              <p>
                <span className="text-[var(--brand-violet-300)]">&gt; </span>
                Does checkout pass against the dev database?
              </p>
              <div>
                <p className="text-white/85">
                  <span className="text-[var(--brand-violet-400)]">● </span>
                  relic · check-keys
                </p>
                <p className="ps-4 text-white/55">DATABASE_URL, STRIPE_SECRET_KEY</p>
                <p className="ps-4 text-white/55">
                  {'{ "ok": true, "checked": 2, "missing": [] }'}
                </p>
              </div>
              <div aria-live="polite">
                <p className="text-white/85">
                  <span
                    className={cn(
                      "text-[var(--brand-violet-400)]",
                      decision === "pending" && "animate-pulse",
                    )}
                  >
                    ●{" "}
                  </span>
                  relic · run-with-secrets
                </p>
                <p className="ps-4 text-white/55">npm test -- checkout</p>
                {decision === "pending" && (
                  <p className="ps-4 text-white/55">Waiting for approval…</p>
                )}
                {decision === "allowed" && (
                  <div className="site-enter">
                    <p className="ps-4 text-[var(--brand-violet-300)]">{'{ "exitCode": 0 }'}</p>
                    <p className="mt-5">Yes. The checkout tests exit with 0.</p>
                  </div>
                )}
                {decision === "denied" && (
                  <div className="site-enter">
                    <p className="ps-4 text-white/55">Declined. The command did not run.</p>
                    <p className="mt-5">I couldn’t run the tests without your approval.</p>
                  </div>
                )}
              </div>
            </div>
          </Window>

          <div
            lang="en-US"
            dir="ltr"
            role="group"
            aria-label="Approve command with secrets?"
            className="window relative z-10 bg-[#1a162b]/90 text-start backdrop-blur-2xl max-lg:mx-2 sm:max-lg:mx-10"
          >
            <div className="flex gap-3.5 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
              <span className="grid size-11 shrink-0 place-items-center rounded-[0.7rem] bg-[var(--brand-violet-950)] shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_0_0_1px_rgb(255_255_255/0.08)]">
                {/* oxlint-disable-next-line nextjs/no-img-element */}
                <img src="/relic-mark-light.svg" alt="" className="size-7" />
              </span>
              <div>
                <p className="font-semibold tracking-[-0.01em]">Approve command with secrets?</p>
                <p className="mt-0.5 text-[13px] leading-5 text-white/65">
                  An AI agent asked Relic to run this command. Nothing has been decrypted yet.
                </p>
              </div>
            </div>
            <div className="space-y-3 border-y border-white/[0.07] bg-black/20 px-5 py-4 text-[13px] sm:px-6">
              <pre className="rounded-lg bg-white/[0.06] px-3.5 py-2.5 font-mono leading-6 whitespace-pre-wrap">
                {["npm", "test", "--", "checkout"].map((argument, index) => (
                  <span key={argument} className="me-4 inline-block">
                    <span className="text-white/40">[{index}]</span> &quot;{argument}&quot;
                  </span>
                ))}
              </pre>
              <dl className="divide-y divide-white/[0.07] rounded-lg bg-white/[0.06] px-3.5">
                <div className="flex flex-wrap justify-between gap-x-4 py-2">
                  <dt className="text-white/60">Key names</dt>
                  <dd className="font-mono">DATABASE_URL, STRIPE_SECRET_KEY</dd>
                </div>
                {REQUEST.map(([name, value]) => (
                  <div key={name} className="flex justify-between gap-4 py-2">
                    <dt className="text-white/60">{name}</dt>
                    <dd className="font-mono">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="flex min-h-[4.25rem] items-center justify-between gap-3 px-5 py-4 sm:px-6">
              {decision === "pending" ? (
                <>
                  <button
                    type="button"
                    onClick={() => setDecision("denied")}
                    className={`${dialogButton} bg-white/12 hover:bg-white/18`}
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision("allowed")}
                    className={`${dialogButton} bg-[var(--brand-violet-600)] hover:bg-[var(--brand-violet-500)]`}
                  >
                    Allow once
                  </button>
                </>
              ) : (
                <>
                  <span className="text-[13px] text-white/65">
                    {decision === "allowed" ? "Allowed once" : "Denied"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDecision("pending")}
                    className={`${dialogButton} bg-white/12 hover:bg-white/18`}
                  >
                    {t("common.retry")}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        <p className="site-container mt-6 text-[0.9375rem] leading-relaxed text-pretty text-muted-foreground">
          {t("home.agentsNote")}
        </p>
      </div>
    </SectionWrapper>
  );
}
