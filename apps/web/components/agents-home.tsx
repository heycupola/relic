"use client";

import { cn } from "@repo/ui/lib/utils";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { AGENTS_PATH } from "@/lib/site";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { DotField } from "./dots";
import { Frame, Hint } from "./scene";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

type Mode = "check" | "review";
type Decision = "pending" | "allowed" | "denied";

const MODES: { id: Mode; title: MessageKey; description: MessageKey; command: string }[] = [
  {
    id: "review",
    title: "home.agentsReview",
    description: "home.agentsReviewText",
    command: "relic mcp --mode review",
  },
  {
    id: "check",
    title: "home.agentsCheck",
    description: "home.agentsCheckText",
    command: "relic mcp --mode check",
  },
];

const REQUEST: [name: MessageKey, value: string][] = [
  ["home.requestCommand", "npm test -- checkout"],
  ["home.requestKeys", "DATABASE_URL, STRIPE_SECRET_KEY"],
  ["team.environment", "development"],
  ["home.requestTimeout", "120s"],
];

export function AgentsHome() {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>("review");
  const [decision, setDecision] = useState<Decision>("pending");

  const select = (next: Mode) => {
    setMode(next);
    setDecision("pending");
  };

  return (
    <SectionWrapper label={t("home.agents")} id="agents">
      <div className="mx-auto grid w-full max-w-5xl lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col px-5 pb-7 sm:px-8 sm:pb-9 lg:ps-12 lg:pe-10">
          <SectionHead
            title={t("home.agents")}
            lead={t("home.agentsLead")}
            className="pb-7 sm:pb-7"
          />
          <div className="border-t border-border">
            {MODES.map(({ id, title, description, command }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(id)}
                  className={cn(
                    "group relative block w-full border-b border-border py-4 ps-5 text-start transition-colors",
                    active ? "bg-electric-ink/[0.06]" : "hover:bg-muted/40",
                    focusRing,
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-y-0 start-0 w-0.5 bg-electric-ink transition-transform duration-300",
                      !active && "scale-y-0",
                    )}
                  />
                  <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pe-4">
                    <span className="font-medium">{t(title)}</span>
                    <code
                      lang="en-US"
                      dir="ltr"
                      className={cn(
                        "font-mono text-xs transition-colors",
                        active ? "text-ink" : "text-foreground/60",
                      )}
                    >
                      {command}
                    </code>
                  </span>
                  <span className="mt-1.5 block pe-4 text-sm leading-relaxed text-pretty text-foreground/65">
                    {t(description)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="pt-6 lg:mt-auto">
            <Link
              href={AGENTS_PATH}
              className={`inline-flex min-h-11 items-center px-5 text-sm font-medium ${secondaryButton}`}
            >
              {t("home.agentsSetup")}
            </Link>
          </div>
        </div>
        <div className="relative flex min-h-[33rem] flex-col justify-center overflow-hidden border-border px-4 py-10 max-lg:border-t sm:px-10 lg:border-s">
          <DotField />
          {/* Both modes share one cell, so the page keeps its height. */}
          <div className="grid items-center">
            <div
              className={cn("col-start-1 row-start-1 min-w-0", mode !== "review" && "invisible")}
            >
              <Hint className="relative mb-4 w-fit bg-background px-2 py-0.5">
                {t("home.agentsHint")}
              </Hint>
              <Conversation question={t("home.agentAskRun")}>
                <div aria-live="polite" className="space-y-4">
                  <Call name="run-with-secrets" detail="npm test -- checkout">
                    {decision === "pending" && t("home.agentWaiting")}
                    {decision === "allowed" && '{ "exitCode": 0 }'}
                    {decision === "denied" && t("home.agentDeclined")}
                  </Call>
                  {/* Both answers keep their space, so the request does not move under the pointer. */}
                  <div className="grid">
                    {(["allowed", "denied"] as const).map((answer) => (
                      <p
                        key={answer}
                        className={cn(
                          "col-start-1 row-start-1",
                          decision === answer ? "site-enter" : "invisible",
                        )}
                      >
                        {t(answer === "allowed" ? "home.agentPassed" : "home.agentBlocked")}
                      </p>
                    ))}
                  </div>
                </div>
              </Conversation>
              <Frame
                localized
                className="relative -mt-3 ms-4 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.45)] sm:ms-16 lg:-me-3"
              >
                <div role="group" aria-label={t("home.approveTitle")}>
                  <div className="px-4 pt-4 pb-3 sm:px-5">
                    <p className="font-medium">{t("home.approveTitle")}</p>
                    <p className="mt-0.5 text-[13px] leading-5 text-pretty text-foreground/65">
                      {t("home.approveText")}
                    </p>
                  </div>
                  <dl className="divide-y divide-border border-y border-border text-[13px]">
                    {REQUEST.map(([name, value]) => (
                      <div
                        key={name}
                        className="flex flex-wrap justify-between gap-x-4 px-4 py-2 sm:px-5"
                      >
                        <dt className="text-foreground/60">{t(name)}</dt>
                        <dd dir="ltr" className="font-mono wrap-anywhere">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex min-h-[4.25rem] items-center justify-end gap-2 px-4 py-3 text-[13px] sm:px-5">
                    {decision === "pending" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setDecision("denied")}
                          className={`min-h-11 px-4 font-medium ${secondaryButton}`}
                        >
                          {t("home.deny")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDecision("allowed")}
                          className={`min-h-11 px-4 ${primaryButton}`}
                        >
                          {t("home.allowOnce")}
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="me-auto text-foreground/65">
                          {t(decision === "allowed" ? "home.allowed" : "home.denied")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDecision("pending")}
                          className={`min-h-11 px-4 font-medium ${secondaryButton}`}
                        >
                          {t("common.retry")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </Frame>
            </div>
            <div className={cn("col-start-1 row-start-1 min-w-0", mode !== "check" && "invisible")}>
              <Conversation question={t("home.agentAskKeys")}>
                <p>{t("home.agentKeysSet")}</p>
              </Conversation>
            </div>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}

function Conversation({ question, children }: { question: string; children: ReactNode }) {
  return (
    <Frame title="claude — shop" localized className="relative">
      <div className="space-y-4 p-4 font-mono text-[13px] leading-6 sm:p-5">
        <p>
          <span className="text-ink select-none">&gt; </span>
          {question}
        </p>
        <Call name="check-keys" detail="DATABASE_URL, STRIPE_SECRET_KEY">
          {'{ "ok": true, "checked": 2, "missing": [] }'}
        </Call>
        {children}
      </div>
    </Frame>
  );
}

function Call({ name, detail, children }: { name: string; detail: string; children: ReactNode }) {
  return (
    <div>
      <p>
        <span aria-hidden="true" className="text-ink select-none">
          ●{" "}
        </span>
        relic · {name}
      </p>
      <p dir="ltr" className="ps-4 text-foreground/60 rtl:text-end">
        {detail}
      </p>
      <p className="ps-4 text-foreground/60">{children}</p>
    </div>
  );
}
