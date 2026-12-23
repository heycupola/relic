"use client";

import { cn } from "@repo/ui/lib/utils";
import { Play, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";
import { DotScene } from "./dot-scene";
import { type CommitState, drawCommit, drawRun, drawSeal } from "./follow-art";
import styles from "./follow-secret.module.css";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { Tabs } from "./tabs";

const SCENES = [
  { title: "home.followRun", Scene: RunScene },
  { title: "home.followCommit", Scene: CommitScene },
  { title: "home.followShare", Scene: ShareScene },
] as const;

const gutter = "px-5 sm:px-8 lg:px-12";

/** Three moments when a value could get out. Each scene is a drawing, a sentence and one thing to press. */
export function FollowSecret() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);

  return (
    <SectionWrapper label={t("home.follow")} id="follow">
      <div className="mx-auto w-full max-w-5xl">
        <SectionHead title={t("home.follow")} className={gutter}>
          <p className="max-w-sm text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
            {t("home.followLead")}
          </p>
        </SectionHead>
        {/* The chosen tab has no line below it, so it opens into its scene. */}
        <Tabs
          id={id}
          label={t("home.follow")}
          tabs={SCENES.map(({ title }, index) => (
            <span
              key={title}
              className="flex items-center gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-1.5"
            >
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center border font-mono text-[11px] leading-none transition-colors",
                  selected === index
                    ? "border-electric-ink bg-electric-ink text-white"
                    : "border-foreground/25",
                )}
              >
                {index + 1}
              </span>
              {t(title)}
            </span>
          ))}
          selected={selected}
          onSelect={setSelected}
          className="border-t border-border"
          tabClassName={cn(
            "relative min-h-16 flex-1 basis-0 border-b border-border bg-muted/40 px-3 py-3 text-start text-[13px] leading-snug not-first:border-s hover:bg-muted/70 sm:px-8 sm:text-[0.9375rem] lg:first:ps-12",
            "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-electric-ink before:opacity-0 before:transition-opacity",
            "aria-selected:border-b-transparent aria-selected:bg-transparent aria-selected:before:opacity-100 aria-selected:hover:bg-transparent",
          )}
        />
        {/* The scenes share one cell, so the page keeps its height when the tab changes. */}
        <div
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${selected}`}
          className={cn("grid", gutter)}
        >
          {SCENES.map(({ title, Scene }, index) => (
            <div
              key={title}
              className={cn(
                "col-start-1 row-start-1 mx-auto flex w-full max-w-2xl min-w-0 flex-col pt-6 pb-8",
                selected !== index && "invisible",
              )}
            >
              <Scene />
            </div>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}

/** A scene from top to bottom: the drawing, what it shows, and the bar with the thing to press. */
function Stage({
  art,
  result,
  children,
}: {
  art: ReactNode;
  result: string;
  /** The bar: what the scene is about on one side, and the button on the other. */
  children: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-1 flex-col">{art}</div>
      <p
        aria-live="polite"
        className="mt-4 flex min-h-[3lh] items-center justify-center text-center text-[0.9375rem] leading-relaxed text-pretty sm:min-h-[2lh]"
      >
        {result}
      </p>
      <div className="mt-4 flex min-h-14 flex-wrap items-center justify-between gap-2 border border-foreground/15 bg-muted/30 p-1.5">
        {children}
      </div>
    </>
  );
}

/** The one button of a scene. A ring marks it while it is the thing to press. */
function Action({
  children,
  icon,
  next,
  disabled,
  onClick,
}: {
  children: ReactNode;
  /** `run` for a command, `again` when the button starts the scene again. */
  icon?: "run" | "again";
  next: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "ms-auto inline-flex min-h-11 shrink-0 items-center gap-2 px-4 text-sm",
        primaryButton,
        next && styles.next,
      )}
    >
      {icon === "run" && <Play aria-hidden="true" className="size-3.5 fill-current" />}
      {icon === "again" && <RotateCcw aria-hidden="true" className="size-3.5" />}
      {children}
    </button>
  );
}

/** Two or more things to choose from, side by side. */
function Choice({
  label,
  options,
  selected,
  next,
  onSelect,
}: {
  label: string;
  options: readonly ReactNode[];
  selected: number;
  /** The option to press now, if there is one. */
  next?: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex border border-foreground/20 text-sm">
      {options.map((option, index) => (
        <button
          key={index}
          type="button"
          aria-pressed={selected === index}
          onClick={() => onSelect(index)}
          className={cn(
            "min-h-11 px-4 text-foreground/65 transition-colors hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background",
            focusRing,
            next === index && styles.next,
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

type Exposure = "readable" | "encrypted" | "none";

// Where a value can be read before, during and after a run, from apps/docs/development/runner.mdx.
const RUNS: {
  name: string;
  folder: Exposure;
  results: readonly [before: MessageKey, running: MessageKey, after: MessageKey];
}[] = [
  {
    name: ".env",
    folder: "readable",
    results: ["home.envBefore", "home.envRunning", "home.envAfter"],
  },
  {
    name: "relic run",
    folder: "encrypted",
    results: ["home.runBefore", "home.runStart", "home.runAfter"],
  },
];

const EXPOSURES: Record<Exposure, MessageKey> = {
  readable: "home.stateVisible",
  encrypted: "home.stateEncrypted",
  none: "home.stateNone",
};

function RunScene() {
  const { t } = useI18n();
  const [run, setRun] = useState(1);
  const [step, setStep] = useState(0);
  const [ran, setRan] = useState<readonly boolean[]>([false, false]);
  const { folder, results } = RUNS[run]!;
  const art = useMemo(() => drawRun(run, step), [run, step]);
  const running = step === 1;
  const other = 1 - run;

  // The command runs for a moment and stops by itself.
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => {
      setStep(2);
      setRan((current) => current.map((value, index) => value || index === run));
    }, 2600);
    return () => clearTimeout(timer);
  }, [running, run]);

  const places: readonly [MessageKey, Exposure][] = [
    ["home.placeFolder", folder],
    ["home.placeCommand", running ? "readable" : "none"],
  ];

  return (
    <Stage
      result={t(results[step]!)}
      art={
        <>
          <div className="relative min-h-36 flex-1">
            <DotScene
              draw={art}
              state={`${run}-${step}`}
              className="absolute inset-0 rtl:-scale-x-100"
            />
          </div>
          <ul className="grid grid-cols-2 gap-x-2 text-center">
            {places.map(([place, exposure], index) => (
              <li key={place} className="flex min-w-0 flex-col items-center gap-1.5">
                <span className="text-[13px] leading-tight text-foreground/65">{t(place)}</span>
                <span
                  className={cn(
                    "border px-2 py-0.5 text-xs leading-5 transition-colors duration-300",
                    exposure === "none" && "border-dashed border-foreground/20 text-foreground/50",
                    exposure === "encrypted" &&
                      "border-electric-ink/50 bg-electric-ink/10 text-ink",
                    // A value that can be read on disk is the one case that is wrong.
                    exposure === "readable" &&
                      (index === 0
                        ? "border-red-600 bg-red-600 text-white"
                        : "border-foreground bg-foreground text-background"),
                  )}
                >
                  {t(EXPOSURES[exposure])}
                </span>
              </li>
            ))}
          </ul>
        </>
      }
    >
      <div lang="en-US" dir="ltr" className="font-mono text-xs">
        <Choice
          label={t("home.followRun")}
          options={RUNS.map(({ name }) => name)}
          selected={run}
          next={step === 2 && ran[run] && !ran[other] ? other : undefined}
          onSelect={(index) => {
            setRun(index);
            setStep(0);
          }}
        />
      </div>
      <Action
        icon="run"
        next={step === 0 && !ran[run]}
        disabled={running}
        onClick={() => setStep(1)}
      >
        {t("home.runGo")}
      </Action>
    </Stage>
  );
}

const COMMIT_RESULTS: Record<CommitState, MessageKey> = {
  leak: "home.commitLeak",
  blocked: "home.commitBlocked",
  fixed: "home.commitFixed",
  done: "home.commitDone",
};

const COMMIT_NEXT: Record<CommitState, CommitState> = {
  leak: "blocked",
  blocked: "fixed",
  fixed: "done",
  done: "leak",
};

function CommitScene() {
  const { t } = useI18n();
  const [state, setState] = useState<CommitState>("leak");
  const art = useMemo(() => drawCommit(state), [state]);
  const leaked = state === "leak" || state === "blocked";

  return (
    <Stage
      result={t(COMMIT_RESULTS[state])}
      art={
        <div className="relative min-h-36 flex-1">
          <DotScene draw={art} state={state} className="absolute inset-0 rtl:-scale-x-100" />
        </div>
      }
    >
      {/* Line 4 of src/billing.ts: first the key itself, then its name. */}
      <code
        lang="en-US"
        dir="ltr"
        className={cn(
          "min-w-0 truncate px-3 py-2.5 font-mono text-xs transition-colors sm:text-[13px]",
          leaked ? "bg-red-600/10" : "bg-electric-ink/10",
        )}
      >
        <span aria-hidden="true" className="me-3 text-foreground/40 select-none">
          4
        </span>
        {leaked ? '"sk_test_example_4eC39HqLyj",' : "process.env.STRIPE_SECRET_KEY!,"}
      </code>
      <Action
        icon={state === "done" ? "again" : state === "blocked" ? undefined : "run"}
        next={state !== "done"}
        onClick={() => setState(COMMIT_NEXT[state])}
      >
        {state === "blocked" ? (
          t("home.commitFix")
        ) : state === "done" ? (
          t("common.retry")
        ) : (
          <code lang="en-US" className="font-mono text-[13px]">
            git commit
          </code>
        )}
      </Action>
    </Stage>
  );
}

const PEOPLE = ["Noah", "Mia"] as const;

function ShareScene() {
  const { t } = useI18n();
  const [removed, setRemoved] = useState(false);
  const [tried, setTried] = useState(0);
  const [touched, setTouched] = useState(false);
  // Removing Noah gives the project a new key. Noah keeps the old one.
  const version = removed ? 4 : 3;
  const versions = [3, version];
  const art = useMemo(() => drawSeal(version, tried === 0 ? 3 : version), [version, tried]);
  const name = PEOPLE[tried];

  const result = () => {
    if (!touched) return t("home.shareBefore");
    if (removed && tried === 0) return t("home.shareAfter", { name });
    return t("home.shareFits", { name });
  };

  return (
    <Stage
      result={result()}
      art={
        <div className="relative min-h-36 flex-1">
          <DotScene draw={art} state={`${version}-${tried}`} className="absolute inset-0" />
        </div>
      }
    >
      <Choice
        label={t("home.shareTry")}
        options={PEOPLE.map((person, index) => (
          <span key={person} className="flex items-baseline gap-2">
            <span dir="ltr" className={cn(removed && index === 0 && "line-through")}>
              {person}
            </span>
            <span
              key={versions[index]}
              className={cn(
                "px-0.5 text-xs whitespace-nowrap opacity-70",
                versions[index]! > 3 && styles.fresh,
              )}
            >
              {t("home.shareKey", { version: versions[index]! })}
            </span>
          </span>
        ))}
        selected={tried}
        next={removed && tried === 0 ? 1 : undefined}
        onSelect={(index) => {
          setTried(index);
          setTouched(true);
        }}
      />
      <Action
        icon={removed ? "again" : undefined}
        next={!removed}
        onClick={() => {
          setRemoved(!removed);
          setTried(0);
          setTouched(!removed);
        }}
      >
        {removed ? t("common.retry") : t("home.shareRemove", { name: PEOPLE[0] })}
      </Action>
    </Stage>
  );
}
