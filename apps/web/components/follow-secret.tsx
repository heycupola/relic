"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";
import { DotScene } from "./dot-scene";
import { type CommitState, drawCommit, drawCopy, drawLock, drawRun } from "./follow-art";
import styles from "./follow-secret.module.css";
import { Hint } from "./scene";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { Tabs } from "./tabs";

const SCENES = [
  { title: "home.followRun", Scene: RunScene },
  { title: "home.followCommit", Scene: CommitScene },
  { title: "home.followShare", Scene: ShareScene },
] as const;

/** Three moments when a value could get out. Each scene can be tried. */
export function FollowSecret() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);

  return (
    <SectionWrapper label={t("home.follow")} id="follow">
      <div className="mx-auto grid w-full max-w-5xl md:grid-cols-[1fr_2fr]">
        <div className="min-w-0">
          <SectionHead
            title={t("home.follow")}
            lead={t("home.followLead")}
            className="px-5 sm:px-8 md:pe-6 lg:ps-12"
          />
          <Tabs
            id={id}
            label={t("home.follow")}
            tabs={SCENES.map(({ title }) => t(title))}
            selected={selected}
            onSelect={setSelected}
            className="border-border max-md:border-t md:flex-col md:border-b"
            tabClassName="relative border-border px-3 py-2.5 before:absolute before:bg-electric-ink before:opacity-0 before:transition-opacity aria-selected:bg-electric-ink/[0.06] aria-selected:before:opacity-100 max-md:flex-1 max-md:before:inset-x-0 max-md:before:top-0 max-md:before:h-0.5 max-md:not-first:border-s sm:px-8 md:min-h-14 md:border-t md:text-start md:before:inset-y-0 md:before:start-0 md:before:w-[3px] lg:ps-12"
          />
        </div>
        <div className="flex min-w-0 flex-col border-border max-md:border-t md:border-s">
          {/* The scenes share one cell, so the page keeps its height when the tab changes. */}
          <div
            id={`${id}-panel`}
            role="tabpanel"
            aria-labelledby={`${id}-${selected}`}
            className="grid flex-1"
          >
            {SCENES.map(({ title, Scene }, index) => (
              <div
                key={title}
                className={cn(
                  "col-start-1 row-start-1 flex min-w-0 flex-col",
                  selected !== index && "invisible",
                )}
              >
                <Scene />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}

function Stage({
  hint,
  art,
  result,
  command,
  children,
}: {
  hint: string;
  /** The drawing on top. It fills the width of the scene. */
  art: ReactNode;
  result: string;
  command: string;
  children: ReactNode;
}) {
  return (
    <>
      <Hint className="px-5 pt-5 sm:px-8">{hint}</Hint>
      <div className="flex min-h-32 flex-1 flex-col px-5 pt-3 sm:min-h-36 sm:px-8 lg:pe-12">
        {art}
      </div>
      <div className="px-5 py-5 sm:px-8 lg:pe-12">{children}</div>
      <div className="border-t border-border px-5 py-4 sm:px-8 lg:pe-12">
        <p
          aria-live="polite"
          className="min-h-[3lh] text-[0.9375rem] leading-relaxed text-pretty sm:min-h-[2lh]"
        >
          {result}
        </p>
        <code
          lang="en-US"
          dir="ltr"
          className="mt-2 block font-mono text-xs leading-5 wrap-anywhere text-ink rtl:text-end"
        >
          {command}
        </code>
      </div>
    </>
  );
}

type Exposure = "readable" | "encrypted";
type Lane = readonly [from: number, to: number, exposure: Exposure] | null;

const STEPS = ["home.stepBefore", "home.stepStart", "home.stepRunning", "home.stepAfter"] as const;
const PLACES = ["home.placeFolder", "home.placeRelic", "home.placeCommand"] as const;

// Where a value can be read at each step, from apps/docs/development/runner.mdx.
const RUNS: {
  name: string;
  command: string;
  lanes: readonly [folder: Lane, relic: Lane, command: Lane];
  results: readonly MessageKey[];
}[] = [
  {
    name: ".env",
    command: "npm test",
    lanes: [[0, 4, "readable"], null, [2, 3, "readable"]],
    results: ["home.envBefore", "home.envStart", "home.envRunning", "home.envAfter"],
  },
  {
    name: "relic run",
    command: "relic run -e development -- npm test",
    lanes: [
      [0, 4, "encrypted"],
      [1, 2, "readable"],
      [2, 3, "readable"],
    ],
    results: ["home.runBefore", "home.runStart", "home.runRunning", "home.runAfter"],
  },
];

const EXPOSURES: Record<Exposure, { label: MessageKey; className: string }> = {
  readable: { label: "home.stateVisible", className: "bg-electric-ink" },
  encrypted: {
    label: "home.stateEncrypted",
    className: cn(styles.sealed, "border border-electric-ink/40"),
  },
};

function RunScene() {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState(1);
  const [step, setStep] = useState(0);
  const [touched, setTouched] = useState(false);
  const { command, lanes, results } = RUNS[run]!;
  const art = useMemo(() => drawRun(run, step), [run, step]);

  // The run plays once when it comes into view, and stops as soon as someone takes over.
  useEffect(() => {
    const element = ref.current;
    if (!element || touched) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        timer = setInterval(
          () => setStep((current) => Math.min(current + 1, STEPS.length - 1)),
          1600,
        );
      },
      { threshold: 0.8 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      clearInterval(timer);
    };
  }, [touched]);

  return (
    <Stage
      hint={t("home.runHint")}
      art={
        <button
          type="button"
          onClick={() => {
            setTouched(true);
            setStep((step + 1) % STEPS.length);
          }}
          className={`relative block w-full flex-1 cursor-pointer ${focusRing}`}
        >
          <span className="sr-only">{t("home.runNext")}</span>
          <DotScene draw={art} state={`${run}-${step}`} className="absolute inset-0" />
        </button>
      }
      result={t(results[step]!)}
      command={command}
    >
      <div ref={ref}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div
            lang="en-US"
            dir="ltr"
            className="flex border border-foreground/20 font-mono text-xs"
          >
            {RUNS.map(({ name }, index) => (
              <button
                key={name}
                type="button"
                aria-pressed={run === index}
                onClick={() => {
                  setTouched(true);
                  setRun(index);
                }}
                className={cn(
                  "min-h-11 px-4 text-foreground/65 transition-colors hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background",
                  focusRing,
                )}
              >
                {name}
              </button>
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-foreground/65">
            {Object.values(EXPOSURES).map(({ label, className }) => (
              <li key={label} className="flex items-center gap-2">
                <span aria-hidden="true" className={cn("h-3 w-5", className)} />
                {t(label)}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-4 grid grid-cols-4 border border-border sm:grid-cols-[8.5rem_repeat(4,minmax(0,1fr))]">
          {STEPS.map((name, index) => (
            <button
              key={name}
              type="button"
              aria-pressed={step === index}
              onClick={() => {
                setTouched(true);
                setStep(index);
              }}
              className={cn(
                "row-start-1 min-h-11 border-border px-1 text-xs text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-pressed:font-medium aria-pressed:text-ink sm:border-s sm:text-[13px]",
                index > 0 && "border-s",
                // The first column holds the names of the places when there is room for them.
                ["sm:col-start-2", "sm:col-start-3", "sm:col-start-4", "sm:col-start-5"][index],
              )}
            >
              {t(name)}
            </button>
          ))}
          {/* The chosen step, from the top of the table to the bottom. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 start-0 w-1/4 border-x border-electric-ink bg-electric-ink/[0.07] transition-transform duration-300 ease-out motion-reduce:transition-none sm:start-[8.5rem] sm:w-[calc((100%-8.5rem)/4)] translate-x-[calc(100%*var(--step))] rtl:translate-x-[calc(-100%*var(--step))]"
            style={{ "--step": step } as CSSProperties}
          />
          {PLACES.map((place, row) => {
            const lane = lanes[row];
            const [from, to, exposure] = lane ?? [0, 0, "readable"];
            const now = lane && step >= from && step < to;
            return (
              <div
                key={place}
                className="col-span-full grid border-t border-border sm:grid-cols-subgrid"
              >
                <span className="px-3 pt-2 text-[13px] text-foreground/75 sm:self-center sm:py-2">
                  {t(place)}
                  <span className="sr-only">
                    : {now ? t(EXPOSURES[exposure].label) : t("home.stateNone")}
                  </span>
                </span>
                <span aria-hidden="true" className="relative col-span-4 h-9 sm:h-12">
                  <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
                  <span
                    className={cn(
                      styles.bar,
                      "absolute inset-y-2 transition-opacity duration-300 sm:inset-y-3",
                      EXPOSURES[exposure].className,
                      !lane && "opacity-0",
                      lane && step < from && "opacity-15",
                    )}
                    style={{ insetInlineStart: `${from * 25}%`, width: `${(to - from) * 25}%` }}
                  />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Stage>
  );
}

const COMMIT_NEXT: Record<CommitState, CommitState> = {
  leak: "blocked",
  blocked: "fixed",
  fixed: "done",
  done: "leak",
};

const COMMIT_RESULTS: Record<CommitState, MessageKey> = {
  leak: "home.commitLeak",
  blocked: "home.commitBlocked",
  fixed: "home.commitFixed",
  done: "home.commitDone",
};

function CommitScene() {
  const { t } = useI18n();
  const [state, setState] = useState<CommitState>("leak");
  const leaked = state === "leak" || state === "blocked";
  const next = () => setState(COMMIT_NEXT[state]);
  const art = useMemo(() => drawCommit(state), [state]);
  const lines = [
    "export const stripe = new Stripe(",
    leaked ? '  "sk_test_example_4eC39HqLyj",' : "  process.env.STRIPE_SECRET_KEY!,",
    ");",
  ];

  return (
    <Stage
      hint={t("home.commitHint")}
      art={
        <button
          type="button"
          onClick={next}
          className={`relative block w-full flex-1 cursor-pointer ${focusRing}`}
        >
          <span className="sr-only">
            {state === "blocked"
              ? t("home.commitFix")
              : state === "done"
                ? t("common.retry")
                : "git commit"}
          </span>
          <DotScene draw={art} state={state} className="absolute inset-0" />
        </button>
      }
      result={t(COMMIT_RESULTS[state])}
      command="relic guard install"
    >
      <div className="border border-foreground/15">
        <div lang="en-US" dir="ltr" className="font-mono text-[13px]">
          <p className="border-b border-border px-4 py-2 text-xs text-foreground/60">
            src/billing.ts
          </p>
          <div className="overflow-hidden py-3 leading-7">
            {lines.map((line, index) => (
              <p
                key={index}
                className={cn(
                  "flex whitespace-pre transition-colors",
                  index === 1 && (leaked ? "bg-red-600/10" : "bg-electric-ink/10"),
                )}
              >
                <span aria-hidden="true" className="w-10 shrink-0 pe-4 text-end text-foreground/40">
                  {index + 3}
                </span>
                <span className="max-sm:text-xs max-sm:leading-7">{line}</span>
              </p>
            ))}
          </div>
          {/* The output of `formatReport` in apps/cli/commands/guard.ts. */}
          <div className="min-h-[8.75rem] max-sm:min-h-[9.5rem] border-t border-border bg-muted/30 px-4 py-3 text-xs leading-6">
            {state === "blocked" && (
              <div className="site-enter">
                <p>
                  <span className="text-ink">$</span> git commit -m &quot;Add billing&quot;
                </p>
                <p>
                  <span className="text-red-700 dark:text-red-400">✗</span> <b>relic guard</b> 1
                  finding in 1 file (staged)
                </p>
                <p className="mt-1 ps-4">src/billing.ts:4:4</p>
                <p className="ps-4 text-foreground/65">
                  <span className="text-ink">STRIPE_SECRET_KEY</span> (development) sk********
                </p>
              </div>
            )}
            {state === "done" && (
              <div className="site-enter">
                <p>
                  <span className="text-ink">$</span> git commit -m &quot;Add billing&quot;
                </p>
                <p>
                  <span className="text-green-700 dark:text-green-400">✓</span> <b>relic guard</b>{" "}
                  No leaks found in 1 file (staged)
                </p>
                <p className="mt-1 text-foreground/65">[main 3f2a91c] Add billing</p>
              </div>
            )}
            {(state === "leak" || state === "fixed") && (
              <p>
                <span className="text-ink">$</span> git add src/billing.ts
              </p>
            )}
          </div>
        </div>
        <div className="flex justify-end border-t border-border p-3">
          {state === "blocked" ? (
            <button
              type="button"
              onClick={next}
              className={`min-h-11 px-4 text-sm ${primaryButton}`}
            >
              {t("home.commitFix")}
            </button>
          ) : state === "done" ? (
            <button
              type="button"
              onClick={next}
              className={`min-h-11 px-4 text-sm ${secondaryButton}`}
            >
              {t("common.retry")}
            </button>
          ) : (
            <button
              type="button"
              onClick={next}
              className={`min-h-11 px-4 text-sm ${primaryButton}`}
            >
              <code lang="en-US" className="font-mono text-[13px]">
                git commit
              </code>
            </button>
          )}
        </div>
      </div>
    </Stage>
  );
}

const PEOPLE: { name: string; role: MessageKey; removable?: boolean }[] = [
  { name: "Ada", role: "home.roleOwner" },
  { name: "Noah", role: "home.roleCollaborator", removable: true },
  { name: "Mia", role: "home.roleCollaborator", removable: true },
  { name: "CI", role: "home.roleService" },
];

// Synthetic ciphertext of one value, before and after the project gets a new key.
const SEALED = ["pTyGJMuHbEL31IeL2HPcHyGcFRl1SPnX", "V5zjR3j1twdTKWTddB+XhkAS1voQG6yy"] as const;

function ShareScene() {
  const { t } = useI18n();
  const [removed, setRemoved] = useState<string | null>(null);
  const [tried, setTried] = useState("Ada");
  const version = removed ? 4 : 3;
  const versionOf = (name: string) => (name === removed ? 3 : version);
  const art = useMemo(
    () => drawLock(version, tried === removed ? 3 : version),
    [version, tried, removed],
  );
  const result = () => {
    if (removed && tried === removed) return t("home.shareAfter", { name: removed });
    if (removed || tried !== "Ada") return t("home.shareFits", { name: tried });
    return t("home.shareBefore");
  };

  return (
    <Stage
      hint={t("home.shareHint")}
      art={
        <div className="relative flex-1">
          <DotScene draw={art} state={`${removed}-${tried}`} className="absolute inset-0" />
        </div>
      }
      result={result()}
      command={`relic member remove ${(removed ?? "noah").toLowerCase()}@example.com`}
    >
      <div className="border border-foreground/15 text-sm">
        <div className="flex min-h-14 items-center justify-between gap-4 border-b border-border bg-muted/30 px-4 py-2">
          <p lang="en-US" dir="ltr" className="min-w-0 font-mono text-xs leading-5">
            <span className="block text-foreground/60">shop / DATABASE_URL</span>
            <span className="block truncate text-ink">{SEALED[removed ? 1 : 0]}</span>
          </p>
          <KeyChip version={version} />
        </div>
        <ul className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
          {PEOPLE.map((person) => (
            <Person
              key={person.name}
              {...person}
              version={versionOf(person.name)}
              tried={tried === person.name}
              removed={removed === person.name}
              onTry={() => setTried(person.name)}
              onRemove={
                person.removable && !removed
                  ? () => {
                      setRemoved(person.name);
                      setTried(person.name);
                    }
                  : undefined
              }
              onRetry={() => {
                setRemoved(null);
                setTried("Ada");
              }}
            />
          ))}
        </ul>
      </div>
    </Stage>
  );
}

interface PersonProps {
  name: string;
  role: MessageKey;
  version: number;
  tried: boolean;
  removed: boolean;
  onTry: () => void;
  onRemove?: () => void;
  onRetry: () => void;
}

/** Someone with a copy of the project key. Their key can be tried in the lock. */
function Person({ name, role, version, tried, removed, onTry, onRemove, onRetry }: PersonProps) {
  const { t } = useI18n();
  const art = useMemo(() => drawCopy(version, tried, removed), [version, tried, removed]);

  return (
    <li className="flex min-w-0 flex-col bg-background">
      <button
        type="button"
        aria-pressed={tried}
        onClick={onTry}
        className="relative block w-full px-3 pt-3 pb-2 text-start transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-pressed:bg-electric-ink/[0.06]"
      >
        {tried && (
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-electric-ink" />
        )}
        <span className="block h-11">
          <DotScene draw={art} state={`${version}-${tried}-${removed}`} cell={3} />
        </span>
        <span className="mt-1 flex items-baseline justify-between gap-2">
          <span dir="ltr" className={cn("truncate font-medium", removed && "line-through")}>
            {name}
          </span>
          <span
            className={cn("text-xs whitespace-nowrap", removed ? "text-foreground/50" : "text-ink")}
          >
            {t("home.shareKey", { version })}
          </span>
        </span>
        <span className="block truncate text-xs text-foreground/60">{t(role)}</span>
      </button>
      <span className="flex min-h-11 flex-1 items-end">
        {(onRemove || removed) && (
          <button
            type="button"
            onClick={removed ? onRetry : onRemove}
            aria-label={removed ? undefined : `${t("settings.remove")}: ${name}`}
            className="min-h-11 w-full border-t border-border px-3 text-start text-[13px] font-medium text-foreground/75 transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground"
          >
            {removed ? t("common.retry") : t("settings.remove")}
          </button>
        )}
      </span>
    </li>
  );
}

function KeyChip({ version }: { version: number }) {
  const { t } = useI18n();
  return (
    <span
      key={version}
      className={cn(
        "shrink-0 border border-electric-ink/40 bg-electric-ink/10 px-2 py-1 text-xs whitespace-nowrap text-ink",
        version > 3 && styles.fresh,
      )}
    >
      {t("home.shareKey", { version })}
    </span>
  );
}
