"use client";

import { cn } from "@repo/ui/lib/utils";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { DotField } from "./dots";
import styles from "./import-home.module.css";
import { Frame } from "./scene";
import { SectionHead, SectionLink } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

// Each run copies what `relic import` prints. The lines, their order, and the reasons come from
// apps/cli/commands/import.ts, apps/cli/lib/import-sources.ts, and apps/docs/guides/importing.mdx.

interface Source {
  /** The file or the tool. Its name is the same in every language. */
  name: string;
  /** What `relic import` takes for it. */
  source: string;
  flags?: string;
  environment: string;
  /** What the plan calls the source. */
  label: string;
  /** Names that the source holds but that are not secrets, and why they stay behind. */
  skipped?: { names: readonly string[]; reason: string };
}

const SOURCES: Source[] = [
  { name: ".env", source: ".env", environment: "development", label: ".env" },
  {
    name: "Doppler",
    source: "doppler",
    environment: "production",
    label: "Doppler",
    skipped: {
      names: ["DOPPLER_CONFIG", "DOPPLER_ENVIRONMENT", "DOPPLER_PROJECT"],
      reason: "Doppler metadata",
    },
  },
  { name: "Infisical", source: "infisical", environment: "development", label: "Infisical" },
  { name: "Vercel", source: "vercel", environment: "production", label: "Vercel (production)" },
  {
    name: "1Password",
    source: "1password",
    flags: "--op-item shop",
    environment: "production",
    label: "1Password (shop)",
    skipped: { names: ["notesPlain"], reason: "1Password notes field" },
  },
];

const SECRETS = ["DATABASE_URL", "REDIS_URL", "STRIPE_SECRET_KEY"];

// The side space of the column that holds the text on a wide screen.
const side = "px-5 sm:px-8 lg:ps-12 lg:pe-10";
const dim = "text-foreground/60";

/**
 * How to bring secrets from where they are now. On a wide screen the sources stand in a list
 * beside the terminal. On a narrow one they are tabs on top of it.
 */
export function ImportHome() {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  // The first run plays when the reader gets to the terminal, and each source plays when it is
  // chosen. A terminal that is on screen when the page loads keeps what it shows.
  const [run, setRun] = useState<"done" | "waiting" | "playing">("done");
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stage.current) return;
    let loaded = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (!loaded) {
          loaded = true;
          if (entry.isIntersecting) observer.disconnect();
          else setRun("waiting");
        } else if (entry.intersectionRatio >= 0.5) {
          observer.disconnect();
          setRun("playing");
        }
      },
      { threshold: [0, 0.5] },
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  const choose = (index: number, tab: HTMLElement) => {
    if (index === selected) return;
    setSelected(index);
    setRun("playing");
    // On a narrow screen the tabs are wider than the page. Bring the chosen one to the middle.
    const list = tab.parentElement;
    if (!list) return;
    const offset = tab.getBoundingClientRect().left - list.getBoundingClientRect().left;
    list.scrollBy({ left: offset - (list.clientWidth - tab.offsetWidth) / 2, behavior: "smooth" });
  };

  return (
    <SectionWrapper label={t("home.import")} id="import">
      <div className="mx-auto grid w-full max-w-5xl lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_auto_1fr]">
        <SectionHead
          title={t("home.import")}
          lead={t("home.importLead")}
          className={cn(side, "pb-7 sm:pb-7")}
        />
        <div className="scrollbar-none flex border-y border-border max-lg:overflow-x-auto lg:ms-12 lg:me-10 lg:block lg:border-b-0">
          {SOURCES.map(({ name, source }, index) => {
            const active = selected === index;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={active}
                onClick={(event) => choose(index, event.currentTarget)}
                className={cn(
                  "group relative border-border text-start transition-colors",
                  "max-lg:min-h-14 max-lg:flex-auto max-lg:shrink-0 max-lg:px-5 max-lg:text-sm max-lg:font-medium max-lg:whitespace-nowrap max-lg:not-first:border-s max-lg:focus-visible:-outline-offset-2 sm:max-lg:px-8",
                  "lg:flex lg:min-h-12 lg:w-full lg:items-baseline lg:justify-between lg:gap-x-4 lg:border-b lg:py-3 lg:ps-5 lg:pe-4",
                  active
                    ? "bg-electric-ink/10"
                    : "hover:bg-muted/40 max-lg:text-foreground/60 max-lg:hover:text-foreground",
                  focusRing,
                )}
              >
                {/* The chosen tab has a line on top. A chosen row only has its background. */}
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-x-0 top-0 h-0.5 bg-electric-ink transition-transform duration-300 lg:hidden",
                    !active && "scale-x-0",
                  )}
                />
                <span lang="en-US" dir="ltr" className="lg:font-medium">
                  {name}
                </span>
                <code
                  lang="en-US"
                  dir="ltr"
                  className={cn(
                    "font-mono text-xs transition-colors max-lg:hidden",
                    active ? "text-ink" : "text-foreground/60",
                  )}
                >
                  relic import {source}
                </code>
              </button>
            );
          })}
        </div>
        <div
          ref={stage}
          className="relative flex flex-col justify-center overflow-hidden border-border px-4 py-8 sm:px-10 sm:py-10 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:border-s"
        >
          <DotField />
          {/* The runs share one cell, so the page keeps its height. */}
          <div className="relative grid items-center">
            {SOURCES.map((source, index) => (
              <div
                key={source.name}
                inert={selected !== index}
                className={cn(
                  "col-start-1 row-start-1 min-w-0",
                  selected !== index && "invisible",
                  selected === index && run !== "done" && styles.run,
                  selected === index && run === "waiting" && styles.waiting,
                )}
              >
                <Run {...source} />
              </div>
            ))}
          </div>
        </div>
        <div
          className={cn(
            side,
            "border-border py-4 max-lg:border-t lg:col-start-1 lg:row-start-3 lg:flex lg:items-end lg:pb-7",
          )}
        >
          <SectionLink href={`${SITE_DOCS_URL}/guides/importing`}>
            {t("home.clientsDocs")}
          </SectionLink>
        </div>
      </div>
    </SectionWrapper>
  );
}

// When each part of a run shows, in seconds. The command is typed first.
const TYPING_STARTS = 0.25;
const SECONDS_PER_KEY = 0.026;

const at = (seconds: number) => ({ "--at": `${seconds.toFixed(2)}s` }) as CSSProperties;

function Line({
  time,
  className,
  children,
}: {
  time: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span className={cn(styles.line, "block", className)} style={at(time)}>
      {/* An empty line keeps its height. */}
      {children ?? "\u00a0"}
    </span>
  );
}

/** The rows of one part of the plan. The CLI pads the names to the longest of them. */
function rows(names: readonly string[], mark: string, note: string, tone: string) {
  const width = Math.max(...names.map((name) => name.length));
  return names.map((name) => (
    <>
      {"    "}
      <span className={tone}>{mark}</span> {name.padEnd(width)}
      {"  "}
      <span className={dim}>{note}</span>
    </>
  ));
}

function Run({ source, flags, environment, label, skipped }: Source) {
  const command = ["relic import", source, "-e", environment, flags].filter(Boolean).join(" ");
  const count = SECRETS.length;

  // The CLI prints the plan at once. Here it comes line after line, fast enough to read as one.
  const plan: ReactNode[] = [
    null,
    <>
      {"  "}
      <b className="font-medium">Import plan</b>
      {"  "}
      <span className={dim}>{label} →</span> shop / {environment}
    </>,
    null,
    <>
      {"  "}
      <span className="text-ink">New</span> <span className={dim}>({count})</span>
    </>,
    ...rows(SECRETS, "+", "shared", "text-ink"),
    null,
    ...(skipped
      ? [
          <>
            {"  "}
            <span className={dim}>Skipped ({skipped.names.length})</span>
          </>,
          ...rows(skipped.names, "-", skipped.reason, dim),
          null,
        ]
      : []),
  ];

  const printed = TYPING_STARTS + command.length * SECONDS_PER_KEY + 0.3;
  const asked = printed + plan.length * 0.03 + 0.25;
  const answered = asked + 0.6;
  const uploading = answered + 0.15;
  const imported = uploading + 0.7;

  return (
    <Frame title="zsh — shop">
      {/* On a narrow screen a long line goes past the edge of the window, and the window scrolls. */}
      <div className={cn(styles.window, "scrollbar-none overflow-x-auto p-4 sm:p-5")}>
        <div className="w-max font-mono text-xs leading-[1.375rem] whitespace-pre sm:text-[13px]">
          <span className="block">
            <span aria-hidden="true" className={cn(dim, "select-none")}>
              ${" "}
            </span>
            <span
              className={cn(styles.typed, "inline-block")}
              style={{ "--keys": command.length } as CSSProperties}
            >
              {command}
            </span>
          </span>
          {plan.map((line, index) => (
            <Line key={index} time={printed + index * 0.03}>
              {line}
            </Line>
          ))}
          <Line time={asked} className={dim}>
            │
          </Line>
          <Line time={asked}>
            <span className="text-ink">◇</span>
            {"  "}Import {count} secrets into {environment}?
          </Line>
          <Line time={answered} className={dim}>
            │{"  "}Yes
          </Line>
          <span className={cn(styles.swap, "block")}>
            <span
              aria-hidden="true"
              className={styles.busy}
              style={{ ...at(uploading), "--for": "0.7s" } as CSSProperties}
            >
              <span className="text-ink">⠋</span> Encrypting and uploading {count} secrets...
            </span>
            <Line time={imported} className="text-ink">
              ✔ Imported {count} secrets ({count} new, 0 updated)
            </Line>
          </span>
        </div>
      </div>
    </Frame>
  );
}
