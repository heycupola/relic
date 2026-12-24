"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { type ComponentProps, Fragment, type ReactNode, useState } from "react";
import { MCP_CLIENTS } from "@/lib/agent-setup";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { AGENTS_PATH } from "@/lib/site";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { DotField } from "./dots";
import { AgentIcon } from "./icons/agent-icons";
import { Frame } from "./scene";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

type Mode = "check" | "review";
type Decision = "pending" | "allowed" | "denied";

const DECISIONS: Decision[] = ["pending", "allowed", "denied"];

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

// The side space of the column that holds the text on a wide screen.
const side = "px-5 sm:px-8 lg:ps-12 lg:pe-10";

/**
 * What an agent can do in each mode. On a wide screen the modes stand beside the scene, each with
 * its text. On a narrow one they are two tabs on top of the scene, and the scene is as tall as the
 * chosen mode needs.
 */
export function AgentsHome() {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>("review");
  const [decision, setDecision] = useState<Decision>("pending");

  // Both answers share one cell, so they take the same room whichever one shows.
  const answers = (
    <div className="grid pt-4">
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
  );

  const select = (next: Mode) => {
    setMode(next);
    setDecision("pending");
  };

  return (
    <SectionWrapper label={t("home.agents")} id="agents">
      <div className="mx-auto grid w-full max-w-5xl lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_auto_1fr]">
        <SectionHead
          title={t("home.agents")}
          lead={t("home.agentsLead")}
          className={cn(side, "pb-7 sm:pb-7")}
        />
        <div className="grid grid-cols-2 border-t border-border lg:ms-12 lg:me-10 lg:block">
          {MODES.map(({ id, title, description, command }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => select(id)}
                className={cn(
                  "group relative block w-full border-b border-border text-start transition-colors",
                  "max-lg:min-h-14 max-lg:px-5 max-lg:py-3 max-lg:text-sm max-lg:leading-snug max-lg:font-medium max-lg:not-first:border-s max-lg:focus-visible:-outline-offset-2 sm:max-lg:px-8",
                  "lg:py-4 lg:ps-5",
                  active
                    ? "bg-electric-ink/[0.06]"
                    : "hover:bg-muted/40 max-lg:text-foreground/60 max-lg:hover:text-foreground",
                  focusRing,
                )}
              >
                {/* The mark of the chosen mode: a line on top of a tab, or at the side of a row. */}
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute bg-electric-ink transition-transform duration-300 max-lg:inset-x-0 max-lg:-top-px max-lg:h-0.5 lg:inset-y-0 lg:start-0 lg:w-0.5",
                    !active && "max-lg:scale-x-0 lg:scale-y-0",
                  )}
                />
                <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 lg:pe-4">
                  <span className="lg:font-medium">{t(title)}</span>
                  <code
                    lang="en-US"
                    dir="ltr"
                    className={cn(
                      "font-mono text-xs transition-colors max-lg:hidden",
                      active ? "text-ink" : "text-foreground/60",
                    )}
                  >
                    {command}
                  </code>
                </span>
                <span className="mt-1.5 block pe-4 text-sm leading-relaxed text-pretty text-foreground/65 max-lg:hidden">
                  {t(description)}
                </span>
              </button>
            );
          })}
        </div>
        {/* A tab has no room for its text, so the text of the chosen one stands below the tabs. */}
        <div className={cn("border-b border-border py-4 lg:hidden", side)}>
          {MODES.map(({ id, description, command }) => (
            <div key={id} hidden={mode !== id}>
              <p className="max-w-lg text-sm leading-relaxed text-pretty text-foreground/75">
                {t(description)}
              </p>
              <code lang="en-US" dir="ltr" className="mt-2 block font-mono text-xs text-ink">
                {command}
              </code>
            </div>
          ))}
        </div>
        <div className="relative flex flex-col justify-center overflow-hidden border-border px-4 py-8 sm:px-10 sm:py-10 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:min-h-[33rem] lg:border-s">
          <DotField />
          {/* On a wide screen both modes share one cell, so the page keeps its height. */}
          <div className="grid items-center">
            {/*
              On a narrow screen the two windows stand in steps. The answer of the agent takes no
              room until there is one, and then it pushes the request down. An unseen copy of it
              below the request gives the same room back, so nothing else on the page moves.
            */}
            <div
              className={cn(
                "col-start-1 row-start-1 min-w-0",
                mode !== "review" && "max-lg:hidden lg:invisible",
              )}
            >
              <Conversation
                brief
                question={t("home.agentAskRun")}
                className="max-sm:me-4 max-sm:pb-8"
              >
                <div aria-live="polite">
                  <Call name="run-with-secrets" detail="npm test -- checkout">
                    {/* The three results share one cell: one of them is longer than a line on a small phone. */}
                    <span className="grid">
                      {DECISIONS.map((state) => (
                        <span
                          key={state}
                          className={cn(
                            "col-start-1 row-start-1",
                            decision !== state && "invisible",
                          )}
                        >
                          {state === "pending" && t("home.agentWaiting")}
                          {state === "allowed" && <Output>{'{ "exitCode": 0 }'}</Output>}
                          {state === "denied" && t("home.agentDeclined")}
                        </span>
                      ))}
                    </span>
                  </Call>
                  <Fold open={decision !== "pending"}>{answers}</Fold>
                </div>
              </Conversation>
              <Frame
                localized
                className="relative -mt-8 ms-4 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.45)] sm:-mt-3 sm:ms-16 lg:-me-3"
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
              <Fold
                aria-hidden="true"
                open={decision === "pending"}
                className="invisible me-4 px-[calc(1rem+1px)] font-mono text-xs leading-[1.375rem] sm:hidden"
              >
                {answers}
              </Fold>
            </div>
            <div
              className={cn(
                "col-start-1 row-start-1 min-w-0",
                mode !== "check" && "max-lg:hidden lg:invisible",
              )}
            >
              <Conversation question={t("home.agentAskKeys")}>
                <p>{t("home.agentKeysSet")}</p>
              </Conversation>
            </div>
          </div>
        </div>
        <div
          className={cn(
            side,
            "border-border py-6 max-lg:border-t lg:col-start-1 lg:row-start-3 lg:flex lg:items-end lg:pb-9",
          )}
        >
          <SetupLink />
        </div>
      </div>
    </SectionWrapper>
  );
}

/** The link to the setup page. It shows the agents that Relic can be set up in. */
function SetupLink() {
  const { t } = useI18n();
  return (
    <Link
      href={AGENTS_PATH}
      className={`group inline-flex min-h-12 items-stretch text-sm font-medium ${secondaryButton}`}
    >
      <span
        aria-hidden="true"
        className="flex items-center gap-2.5 border-e border-foreground/20 px-3.5 transition-colors group-hover:border-foreground/40"
      >
        {MCP_CLIENTS.map((client, index) => (
          // On hover the marks light up one after the other.
          <span
            key={client}
            style={{ transitionDelay: `${index * 45}ms` }}
            className="text-foreground/65 transition-colors duration-300 group-hover:text-ink group-focus-visible:text-ink"
          >
            <AgentIcon client={client} className="size-4" />
          </span>
        ))}
      </span>
      <span className="flex items-center gap-2 px-4">
        {t("home.agentsSetup")}
        <ArrowRight
          aria-hidden="true"
          className="size-4 shrink-0 text-ink transition-transform duration-300 motion-safe:group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:motion-safe:group-hover:-translate-x-0.5"
        />
      </span>
    </Link>
  );
}

/** A block that takes no room on a narrow screen until it is open. A wider screen always keeps its room. */
function Fold({ open, className, children, ...rest }: ComponentProps<"div"> & { open: boolean }) {
  return (
    <div
      {...rest}
      className={cn(
        "grid transition-[grid-template-rows] duration-300 sm:grid-rows-[1fr]",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        className,
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

// What `check-keys` answers. It breaks between its parts when the window is narrow.
const CHECKED = ['{ "ok": true,', '"checked": 2,', '"missing": [] }'];

function Conversation({
  question,
  brief = false,
  className,
  children,
}: {
  question: string;
  /** On a narrow screen the conversation starts at its last call. */
  brief?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Frame title="claude — shop" localized className={cn("relative", className)}>
      <div className="space-y-4 p-4 font-mono text-xs leading-[1.375rem] sm:p-5 sm:text-[13px] sm:leading-6">
        <p>
          <span className="text-ink select-none">&gt; </span>
          {question}
        </p>
        <Call
          name="check-keys"
          detail="DATABASE_URL, STRIPE_SECRET_KEY"
          className={brief ? "max-sm:hidden" : undefined}
        >
          <Output>
            {CHECKED.map((part, index) => (
              <Fragment key={part}>
                {index > 0 && " "}
                <span className="inline-block whitespace-nowrap">{part}</span>
              </Fragment>
            ))}
          </Output>
        </Call>
        {children}
      </div>
    </Frame>
  );
}

/** What a tool wrote. It keeps its order in a language that reads from right to left. */
function Output({ children }: { children: ReactNode }) {
  return (
    <span dir="ltr" className="block rtl:text-end">
      {children}
    </span>
  );
}

function Call({
  name,
  detail,
  className,
  children,
}: {
  name: string;
  detail: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <p>
        <span aria-hidden="true" className="text-ink select-none">
          ●{" "}
        </span>
        relic · {name}
      </p>
      <p className="ps-4 text-foreground/60">
        <Output>{detail}</Output>
      </p>
      <p className="ps-4 text-foreground/60">{children}</p>
    </div>
  );
}
