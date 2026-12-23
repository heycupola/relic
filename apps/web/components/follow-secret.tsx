"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  ArrowLeftRight,
  Check,
  GitCommitHorizontal,
  type LucideIcon,
  Play,
  RotateCcw,
  SquareTerminal,
  UserMinus,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton, rowActionButton, rowDangerButton } from "@/lib/styles";
import { DotScene } from "./dot-scene";
import { type CommitState, drawCommit, drawCopy, drawLock, drawRun } from "./follow-art";
import styles from "./follow-secret.module.css";
import { Hint } from "./scene";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { Tabs } from "./tabs";

interface SceneProps {
  /** Called when someone has seen the scene to its end. */
  onDone: () => void;
}

const SCENES: { title: MessageKey; Icon: LucideIcon; Scene: (props: SceneProps) => ReactNode }[] = [
  { title: "home.followRun", Icon: SquareTerminal, Scene: RunScene },
  { title: "home.followCommit", Icon: GitCommitHorizontal, Scene: CommitScene },
  { title: "home.followShare", Icon: UserMinus, Scene: ShareScene },
];

const gutter = "px-5 sm:px-8 lg:px-12";

/** Three moments when a value could get out. Each scene can be tried. */
export function FollowSecret() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const [done, setDone] = useState<readonly number[]>([]);
  const finish = useMemo(
    () =>
      SCENES.map(
        (_, index) => () =>
          setDone((current) => (current.includes(index) ? current : [...current, index])),
      ),
    [],
  );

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
          tabs={SCENES.map(({ title, Icon }, index) => (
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
                {done.includes(index) ? (
                  <Check aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
                ) : (
                  index + 1
                )}
              </span>
              <span className="flex items-center gap-2">
                {t(title)}
                <Icon aria-hidden="true" className="size-4 opacity-60 max-md:hidden" />
              </span>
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
          className="grid"
        >
          {SCENES.map(({ title, Scene }, index) => (
            <div
              key={title}
              className={cn(
                "col-start-1 row-start-1 flex min-w-0 flex-col",
                // A phone shows one scene at its own height. A wide screen keeps the height of the tallest.
                selected !== index && "invisible max-md:hidden",
              )}
            >
              <Scene onDone={finish[index]!} />
            </div>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}

function Stage({
  hint,
  aside,
  result,
  command,
  children,
}: {
  hint: string;
  /** A control that belongs to the whole scene. */
  aside?: ReactNode;
  result: string;
  /** The real command behind the scene. */
  command?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div
        className={cn(
          "flex min-h-[4.25rem] flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-4",
          gutter,
        )}
      >
        <Hint>{hint}</Hint>
        {aside}
      </div>
      <div className={cn("flex flex-1 flex-col pt-3 pb-6", gutter)}>{children}</div>
      <div
        className={cn(
          "flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 border-t border-border py-4",
          gutter,
        )}
      >
        <p
          aria-live="polite"
          className="min-h-[3lh] max-w-2xl min-w-0 flex-1 basis-80 text-[0.9375rem] leading-relaxed text-pretty sm:min-h-[2lh]"
        >
          {result}
        </p>
        {command && (
          <code
            lang="en-US"
            dir="ltr"
            className="font-mono text-xs leading-5 wrap-anywhere text-ink"
          >
            {command}
          </code>
        )}
      </div>
    </>
  );
}

/** A command line with the button that runs it. */
function Prompt({ command, children }: { command: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 py-1.5 ps-4 pe-1.5">
      <code
        lang="en-US"
        dir="ltr"
        className="scrollbar-none min-w-0 flex-1 overflow-x-auto py-2 font-mono text-xs whitespace-nowrap sm:text-[13px]"
      >
        <span aria-hidden="true" className="me-3 text-ink select-none">
          $
        </span>
        {command}
      </code>
      {children}
    </div>
  );
}

function RunButton({
  again,
  next,
  disabled,
  onClick,
}: {
  again?: boolean;
  /** Marks the button as the thing to press now. */
  next: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  const Icon = again ? RotateCcw : Play;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-2 px-4 text-sm",
        primaryButton,
        next && styles.next,
      )}
    >
      <Icon aria-hidden="true" className={cn("size-3.5", !again && "fill-current")} />
      {/* On a phone the longer word would push the command out of its line. */}
      <span className={cn(again && "max-sm:sr-only")}>
        {t(again ? "common.retry" : "home.runGo")}
      </span>
    </button>
  );
}

type Exposure = "readable" | "encrypted";
type Lane = readonly [from: number, to: number, exposure: Exposure] | null;

const STEPS = ["home.stepBefore", "home.stepStart", "home.stepRunning", "home.stepAfter"] as const;
const PLACES = ["home.placeFolder", "home.placeRelic", "home.placeCommand"] as const;
const LAST = STEPS.length - 1;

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

function RunScene({ onDone }: SceneProps) {
  const { t } = useI18n();
  const [run, setRun] = useState(1);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ran, setRan] = useState<readonly boolean[]>([false, false]);
  const { command, lanes, results } = RUNS[run]!;
  const art = useMemo(() => drawRun(run, step), [run, step]);
  const other = 1 - run;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(
      () => {
        setStep(step + 1);
        if (step + 1 < LAST) return;
        setPlaying(false);
        const next = ran.map((value, index) => value || index === run);
        setRan(next);
        if (next.every(Boolean)) onDone();
      },
      step === 2 ? 2400 : 1300,
    );
    return () => clearTimeout(timer);
  }, [playing, step, run, ran, onDone]);

  const choose = (index: number) => {
    setRun(index);
    setStep(0);
    setPlaying(false);
  };

  return (
    <Stage
      hint={t("home.runHint")}
      result={t(results[step]!)}
      aside={
        <div lang="en-US" dir="ltr" className="flex border border-foreground/20 font-mono text-xs">
          {RUNS.map(({ name }, index) => (
            <button
              key={name}
              type="button"
              aria-pressed={run === index}
              onClick={() => choose(index)}
              className={cn(
                "min-h-11 px-4 text-foreground/65 transition-colors hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background",
                focusRing,
                !playing && step === LAST && index === other && !ran[other] && styles.next,
              )}
            >
              {name}
            </button>
          ))}
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center">
        <div className="relative min-h-28 flex-1 sm:min-h-36">
          <DotScene
            draw={art}
            state={`${run}-${step}`}
            className="absolute inset-0 rtl:-scale-x-100"
          />
        </div>
        <ul className="grid grid-cols-3 gap-x-2 pt-1 pb-5 text-center">
          {PLACES.map((place, row) => {
            const [from, to, exposure] = lanes[row] ?? [0, 0, "readable"];
            const now = step >= from && step < to ? exposure : "none";
            return (
              <li key={place} className="flex min-w-0 flex-col items-center gap-1.5">
                <span className="text-[13px] leading-tight text-foreground/75">{t(place)}</span>
                <span
                  className={cn(
                    "border px-2 py-0.5 text-xs leading-5 transition-colors duration-300",
                    now === "none" && "border-dashed border-foreground/20 text-foreground/50",
                    now === "encrypted" && "border-electric-ink/50 bg-electric-ink/10 text-ink",
                    now === "readable" &&
                      (row === 0
                        ? "border-red-600 bg-red-600 text-white"
                        : "border-foreground bg-foreground text-background"),
                  )}
                >
                  {t(
                    now === "none"
                      ? "home.stateNone"
                      : now === "encrypted"
                        ? "home.stateEncrypted"
                        : "home.stateVisible",
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="border border-foreground/15 bg-muted/30">
          <Prompt command={command}>
            <RunButton
              next={!playing && step === 0 && !ran[run]}
              disabled={playing}
              onClick={() => {
                setStep(1);
                setPlaying(true);
              }}
            />
          </Prompt>
          <div className="grid grid-cols-4 border-t border-border bg-background">
            {STEPS.map((name, index) => (
              <button
                key={name}
                type="button"
                aria-pressed={step === index}
                onClick={() => {
                  setPlaying(false);
                  setStep(index);
                }}
                className="group flex min-h-12 flex-col items-center justify-center gap-1.5 pt-1 text-xs text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-pressed:font-medium aria-pressed:text-foreground sm:text-[13px]"
              >
                <span aria-hidden="true" className="flex w-full items-center">
                  <span
                    className={cn(
                      "h-px flex-1 transition-colors duration-300",
                      index === 0 ? "invisible" : index <= step ? "bg-electric-ink" : "bg-border",
                    )}
                  />
                  <span
                    className={cn(
                      "size-2.5 border transition-colors duration-300",
                      index <= step
                        ? "border-electric-ink bg-electric-ink"
                        : "border-foreground/40 group-hover:border-foreground",
                      index === step && "ring-4 ring-electric-ink/20",
                    )}
                  />
                  <span
                    className={cn(
                      "h-px flex-1 transition-colors duration-300",
                      index === LAST ? "invisible" : index < step ? "bg-electric-ink" : "bg-border",
                    )}
                  />
                </span>
                {t(name)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Stage>
  );
}

const COMMIT_RESULTS: Record<CommitState, MessageKey> = {
  leak: "home.commitLeak",
  blocked: "home.commitBlocked",
  fixed: "home.commitFixed",
  done: "home.commitDone",
};

function CommitScene({ onDone }: SceneProps) {
  const { t } = useI18n();
  const [leaked, setLeaked] = useState(true);
  const [outcome, setOutcome] = useState<"blocked" | "done" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const state: CommitState = outcome ?? (leaked ? "leak" : "fixed");
  const art = useMemo(() => drawCommit(state), [state]);

  const commit = () => {
    if (outcome === "done") {
      setLeaked(true);
      setOutcome(null);
      return;
    }
    setAttempt(attempt + 1);
    setOutcome(leaked ? "blocked" : "done");
    if (!leaked) onDone();
  };

  return (
    <Stage
      hint={t("home.commitHint")}
      result={t(COMMIT_RESULTS[state])}
      command="relic guard install"
    >
      <div className="mx-auto h-24 w-full max-w-3xl sm:h-32">
        <DotScene draw={art} state={`${state}-${attempt}`} className="rtl:-scale-x-100" />
      </div>
      <div
        lang="en-US"
        dir="ltr"
        className="mt-4 grid flex-1 border border-foreground/15 font-mono text-[13px] md:grid-cols-2"
      >
        <div className="min-w-0">
          <p className="border-b border-border px-4 py-2 text-xs text-foreground/60">
            src/billing.ts
          </p>
          <div className="py-3 leading-8">
            <Line number={3}>export const stripe = new Stripe(</Line>
            {/* The line with the key. It switches between the key and its name. */}
            <button
              type="button"
              aria-pressed={!leaked}
              aria-label={t("home.commitFix")}
              title={t("home.commitFix")}
              onClick={() => {
                setLeaked(!leaked);
                setOutcome(null);
              }}
              className={cn(
                "group flex w-full items-center text-start transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground",
                leaked
                  ? "bg-red-600/10 hover:bg-red-600/20"
                  : "bg-electric-ink/10 hover:bg-electric-ink/20",
                outcome === "blocked" && styles.next,
              )}
            >
              <span aria-hidden="true" className="w-10 shrink-0 pe-4 text-end text-foreground/40">
                4
              </span>
              <span className="min-w-0 flex-1 truncate whitespace-pre max-sm:text-xs">
                {leaked ? '  "sk_test_example_4eC39HqLyj",' : "  process.env.STRIPE_SECRET_KEY!,"}
              </span>
              <span
                aria-hidden="true"
                className="me-1.5 grid size-7 shrink-0 place-items-center border border-foreground/25 bg-background text-foreground/75 transition-colors group-hover:border-foreground group-hover:text-foreground"
              >
                <ArrowLeftRight className="size-3.5" />
              </span>
            </button>
            <Line number={5}>);</Line>
          </div>
        </div>
        <div className="flex min-w-0 flex-col border-border bg-muted/30 max-md:border-t md:border-s">
          <Prompt command={'git commit -m "Add billing"'}>
            <RunButton again={outcome === "done"} next={outcome === null} onClick={commit} />
          </Prompt>
          {/* The output of `formatReport` in apps/cli/commands/guard.ts. */}
          <div className="min-h-[5.75rem] flex-1 border-t border-border px-4 py-3 text-xs leading-6 max-sm:min-h-[9.5rem]">
            {outcome === "blocked" && (
              <div key={attempt} className="site-enter">
                <p>
                  <span className="text-red-700 dark:text-red-400">✗</span> <b>relic guard</b> 1
                  finding in 1 file (staged)
                </p>
                <p className="ps-4">src/billing.ts:4:4</p>
                <p className="ps-4 text-foreground/65">
                  <span className="text-ink">STRIPE_SECRET_KEY</span> (development) sk********
                </p>
              </div>
            )}
            {outcome === "done" && (
              <div className="site-enter">
                <p>
                  <span className="text-green-700 dark:text-green-400">✓</span> <b>relic guard</b>{" "}
                  No leaks found in 1 file (staged)
                </p>
                <p className="text-foreground/65">[main 3f2a91c] Add billing</p>
              </div>
            )}
            {outcome === null && <span aria-hidden="true" className={styles.cursor} />}
          </div>
        </div>
      </div>
    </Stage>
  );
}

function Line({ number, children }: { number: number; children: string }) {
  return (
    <p className="flex whitespace-pre">
      <span aria-hidden="true" className="w-10 shrink-0 pe-4 text-end text-foreground/40">
        {number}
      </span>
      <span className="max-sm:text-xs">{children}</span>
    </p>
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

function ShareScene({ onDone }: SceneProps) {
  const { t } = useI18n();
  const [removed, setRemoved] = useState<string | null>(null);
  const [tried, setTried] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const version = removed ? 4 : 3;
  const versionOf = (name: string) => (name === removed ? 3 : version);
  const triedVersion = tried === null ? null : tried === removed ? 3 : version;
  const art = useMemo(() => drawLock(version, triedVersion), [version, triedVersion]);
  const others = PEOPLE.filter(({ name, removable }) => removable && name !== removed);

  // What to press next: try a key, remove its owner, then try a key that still fits.
  const next = !tried
    ? { name: "Noah", action: "try" }
    : !removed
      ? {
          name: PEOPLE.find(({ name }) => name === tried)?.removable ? tried : "Noah",
          action: "remove",
        }
      : tried === removed
        ? { name: others[0]!.name, action: "try" }
        : null;

  const result = () => {
    if (!tried) return t("home.shareBefore");
    if (tried === removed) return t("home.shareAfter", { name: tried });
    return t("home.shareFits", { name: tried });
  };

  return (
    <Stage
      hint={t("home.shareHint")}
      result={result()}
      command={`relic member remove ${(removed ?? "noah").toLowerCase()}@example.com`}
      aside={
        // It keeps its place while hidden, so the scene does not move when it appears.
        <button
          type="button"
          onClick={() => {
            setRemoved(null);
            setTried(null);
          }}
          className={cn(rowActionButton, !removed && "invisible")}
        >
          <RotateCcw aria-hidden="true" className="size-3.5" />
          {t("common.retry")}
        </button>
      }
    >
      <div className="grid flex-1 gap-x-10 gap-y-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex min-w-0 flex-col">
          <div className="relative min-h-36 flex-1">
            <DotScene
              draw={art}
              state={`${version}-${tried}-${attempt}`}
              className="absolute inset-0"
            />
          </div>
          <div className="flex min-h-14 items-center justify-between gap-4 border border-foreground/15 bg-muted/30 px-4 py-2">
            <p lang="en-US" dir="ltr" className="min-w-0 font-mono text-xs leading-5">
              <span className="block text-foreground/60">shop / DATABASE_URL</span>
              <span className="block truncate text-ink">{SEALED[removed ? 1 : 0]}</span>
            </p>
            <KeyChip version={version} />
          </div>
        </div>
        <ul className="grid content-start gap-px self-center border border-foreground/15 bg-border text-sm">
          {PEOPLE.map((person) => (
            <Person
              key={person.name}
              {...person}
              version={versionOf(person.name)}
              tried={tried === person.name}
              removed={removed === person.name}
              next={next?.name === person.name ? next.action : undefined}
              onTry={() => {
                setTried(person.name);
                setAttempt(attempt + 1);
                if (removed && person.name !== removed) onDone();
              }}
              settled={removed !== null}
              onRemove={
                person.removable
                  ? () => {
                      setRemoved(person.name);
                      setTried(person.name);
                      setAttempt(attempt + 1);
                    }
                  : undefined
              }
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
  /** Someone has been removed, so nobody else can be. */
  settled: boolean;
  next?: string;
  onTry: () => void;
  onRemove?: () => void;
}

/** Someone with a copy of the project key. Their key can be tried in the lock. */
function Person({
  name,
  role,
  version,
  tried,
  removed,
  settled,
  next,
  onTry,
  onRemove,
}: PersonProps) {
  const { t } = useI18n();
  const art = useMemo(() => drawCopy(version, tried, removed), [version, tried, removed]);

  return (
    <li
      className={cn(
        "relative flex min-h-[3.75rem] flex-wrap items-center gap-x-3 gap-y-1 bg-background py-2 ps-4 pe-2 transition-colors",
        tried && (removed ? "bg-red-600/[0.08]" : "bg-electric-ink/[0.07]"),
      )}
    >
      {tried && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-0 start-0 w-0.5",
            removed ? "bg-red-600" : "bg-electric-ink",
          )}
        />
      )}
      <span className="block h-8 w-14 shrink-0 max-sm:hidden">
        <DotScene draw={art} state={`${version}-${tried}-${removed}`} cell={3} />
      </span>
      <span className="min-w-0 flex-1 basis-24">
        <span className="flex items-baseline gap-2">
          <span dir="ltr" className={cn("truncate font-medium", removed && "line-through")}>
            {name}
          </span>
          <span
            key={version}
            className={cn(
              "px-1 text-xs whitespace-nowrap",
              removed ? "text-foreground/50" : "text-ink",
              version > 3 && styles.fresh,
            )}
          >
            {t("home.shareKey", { version })}
          </span>
        </span>
        <span className="block truncate text-xs text-foreground/60">{t(role)}</span>
      </span>
      <span className="flex shrink-0 gap-1.5">
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`${t("settings.remove")}: ${name}`}
            // It keeps its place after a removal, so the rows keep their height.
            className={cn(
              rowDangerButton,
              next === "remove" && styles.next,
              settled && "invisible",
            )}
          >
            {t("settings.remove")}
          </button>
        )}
        <button
          type="button"
          aria-pressed={tried}
          aria-label={`${t("home.shareTry")}: ${name}`}
          onClick={onTry}
          className={cn(rowActionButton, next === "try" && styles.next)}
        >
          {t("home.shareTry")}
        </button>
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
