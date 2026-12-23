"use client";

import { cn } from "@repo/ui/lib/utils";
import { Play, RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";
import { useReducedMotion } from "./dots";
import styles from "./follow-secret.module.css";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import { type SwayName, SwayObject, type SwayTone } from "./sway-object";
import { Tabs } from "./tabs";

const SCENES = [
  { title: "home.followRun", Scene: RunScene },
  { title: "home.followCommit", Scene: CommitScene },
  { title: "home.followShare", Scene: ShareScene },
] as const;

const gutter = "px-5 sm:px-8 lg:px-12";

/** What a scene needs to know about the page around it. */
const SceneContext = createContext({
  /** The scene is the chosen one. The others keep their place but are not painted. */
  shown: false,
  /** Things may move: the scene is on screen and the reader has not asked for less motion. */
  moving: false,
  /** A new number makes the objects of the scene sway once. */
  nudge: 0,
});

/**
 * Three moments when a value could get out. In each scene the value stands under the place that
 * holds it, and one button sends it on its way.
 */
export function FollowSecret() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // The objects stand still. They sway once when the scene first comes on screen, and once more
  // when its tab is chosen.
  const [nudge, setNudge] = useState(0);
  const still = useReducedMotion();

  useEffect(() => {
    if (!panel.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(Boolean(entry?.isIntersecting));
        if (entry && entry.intersectionRatio >= 0.4) setNudge((count) => count || 1);
      },
      { threshold: [0, 0.4] },
    );
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);

  const select = (index: number) => {
    setSelected(index);
    setNudge((count) => count + 1);
  };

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
          onSelect={select}
          className="border-t border-border"
          tabClassName={cn(
            "relative min-h-16 flex-1 basis-0 border-b border-border bg-muted/40 px-3 py-3 text-start text-[13px] leading-snug not-first:border-s hover:bg-muted/70 sm:px-8 sm:text-[0.9375rem] lg:first:ps-12",
            "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-electric-ink before:opacity-0 before:transition-opacity",
            "aria-selected:border-b-transparent aria-selected:bg-transparent aria-selected:before:opacity-100 aria-selected:hover:bg-transparent",
          )}
        />
        {/* The scenes share one cell, so the page keeps its height when the tab changes. */}
        <div
          ref={panel}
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
              <SceneContext
                value={{
                  shown: selected === index,
                  moving: selected === index && visible && !still,
                  nudge: selected === index ? nudge : 0,
                }}
              >
                <Scene />
              </SceneContext>
            </div>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}

const COLUMNS = { 2: "grid-cols-2", 3: "grid-cols-3" } as const;

/** How far along the lane a place stands, in percent. */
const at = (index: number, columns: number) => ((index + 0.5) / columns) * 100;

/** A scene from top to bottom: the places, the lane a value moves along, what it shows, and the bar. */
function Stage({
  columns,
  places,
  lane,
  result,
  children,
}: {
  columns: keyof typeof COLUMNS;
  /** One place for each column. */
  places: ReactNode;
  /** What stands under each place, and whatever is on its way between them. */
  lane: ReactNode;
  result: string;
  /** The bar: what the scene is about on one side, and the button on the other. */
  children: ReactNode;
}) {
  return (
    <div className={cn(styles.stage, "flex flex-1 flex-col border border-foreground/15")}>
      <div className="flex flex-1 flex-col justify-center px-2 pt-5 sm:px-8 sm:pt-7">
        <div className={cn("grid", COLUMNS[columns])}>{places}</div>
        <div
          className={cn(
            "relative isolate mt-1.5 grid h-8 items-center justify-items-center",
            COLUMNS[columns],
          )}
        >
          {lane}
        </div>
      </div>
      <p
        aria-live="polite"
        className="mx-auto my-4 flex min-h-[3lh] max-w-xl items-center px-3 text-center text-sm leading-relaxed text-pretty sm:min-h-[2lh] sm:px-4 sm:text-[0.9375rem]"
      >
        {result}
      </p>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-t border-foreground/15 bg-muted/30 p-1.5">
        {children}
      </div>
    </div>
  );
}

// A place has the same box whether it can be pressed or not, so the objects stand in one row.
const place = "flex min-w-0 flex-col items-center border px-0.5 pt-1 pb-1.5 sm:px-2";
const placeLabel = "mt-1 max-w-full truncate px-1 text-[13px] leading-5";

/** Somewhere a value can be: an object, and its name below it. */
function Place({
  label,
  mono = false,
  onPress,
  children,
}: {
  label: string;
  /** For a name that is written the same in every language, such as a file name. */
  mono?: boolean;
  /** A shortcut for the pointer. A button in the bar does the same for everyone. */
  onPress?: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(place, "border-transparent")}>
      {onPress ? (
        <div
          onClick={onPress}
          className="cursor-pointer transition-transform duration-200 hover:-translate-y-1 active:translate-y-0"
        >
          {children}
        </div>
      ) : (
        children
      )}
      <span
        {...(mono && { lang: "en-US", dir: "ltr" })}
        className={cn(placeLabel, "text-foreground/70", mono && "font-mono text-xs")}
      >
        {label}
      </span>
    </div>
  );
}

const REACTIONS = {
  /** The object says no. */
  shake: {
    duration: 460,
    frames: [0, -6, 5, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
  },
  /** The object takes something in. */
  pop: {
    duration: 520,
    frames: [
      { transform: "scale(1)" },
      { transform: "scale(1.14)", offset: 0.3 },
      { transform: "scale(1)" },
    ],
  },
  /** A key is tried. */
  turn: {
    duration: 420,
    frames: [
      { transform: "rotate(0deg)" },
      { transform: "rotate(-16deg)", offset: 0.35 },
      { transform: "rotate(0deg)" },
    ],
  },
} as const;

interface ThingProps {
  name: SwayName;
  tone?: SwayTone;
  accent?: SwayTone;
  /** A soft light behind the object. */
  glow?: "ink" | "red";
  /** The object sways while it has something to do. */
  busy?: boolean;
  /** How the object answers what just happened. A new `beat` plays the same answer again. */
  reaction?: keyof typeof REACTIONS;
  beat?: number;
  /** Milliseconds before the object answers. */
  delay?: number;
  /** Its place in the row, from 0. Each object starts its sway a little after the one before it. */
  order?: number;
  className?: string;
}

/** An object of a scene. */
function Thing({
  name,
  tone,
  accent,
  glow,
  busy = false,
  reaction,
  beat,
  delay = 0,
  order = 0,
  className,
}: ThingProps) {
  const { shown, nudge } = useContext(SceneContext);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!reaction || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { frames, duration } = REACTIONS[reaction];
    const animation = ref.current?.animate([...frames], {
      duration,
      delay,
      easing: "cubic-bezier(0.3, 0, 0.3, 1)",
    });
    return () => animation?.cancel();
  }, [reaction, beat, delay]);

  return (
    <span className={cn("relative block size-20 sm:size-32", className)}>
      <span aria-hidden="true" className={styles.glow} data-tone={glow} />
      <span ref={ref} className="relative block size-full">
        <SwayObject
          name={name}
          tone={tone}
          accent={accent}
          swaying={busy}
          nudge={nudge}
          delay={order * 150}
          paused={!shown}
          className="size-full"
        />
      </span>
    </span>
  );
}

// The key of the example, as the code would hold it, and as it stands under each project key.
const VALUE = "sk_test_example_4eC39HqLyj";
const NAME = "STRIPE_SECRET_KEY";
const CIPHERS = ["Ha/2o76umfXfKm/r+Q9dT1bwZe", "q7Lw/Tz0+VbN3xKc8RyGdE1uPa"] as const;
const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const scramble = () =>
  Array.from(VALUE, () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join("");

/** `sealed` is encrypted, `plain` can be read where that is right, and `leaked` where it is wrong. */
type TokenLook = "sealed" | "plain" | "leaked" | "name";

const TOKENS: Record<TokenLook, string> = {
  sealed:
    "border-electric-ink/60 bg-[color-mix(in_oklab,var(--electric-ink)_14%,var(--background))] text-ink",
  plain: "border-foreground/70 bg-background text-foreground",
  // A value that can be read where it should not be is the one thing that is wrong.
  leaked: "border-(--leak) bg-(--leak) text-white",
  name: "border-foreground/30 bg-muted text-foreground/85",
};

const tokenBox =
  "inline-flex h-7 items-center border px-1.5 font-mono text-[11px] leading-none whitespace-nowrap sm:px-2 sm:text-xs";

interface TokenProps {
  look: TokenLook;
  /** The ciphertext of a sealed value. With a new one, every glyph changes before it settles. */
  cipher?: number;
  /** The value arrives sealed and opens where it stands. */
  decode?: boolean;
  className?: string;
}

/** The value that the scenes follow, as it looks in one place. */
function Token({ look, cipher = 0, decode = false, className }: TokenProps) {
  const { moving } = useContext(SceneContext);
  const target = look === "sealed" ? 0 : VALUE.length;
  // How many characters can be read. The rest is ciphertext.
  const [count, setCount] = useState(decode ? 0 : target);
  const [glyphs, setGlyphs] = useState<string>(CIPHERS[cipher]!);
  const [storm, setStorm] = useState(false);
  const [settled, setSettled] = useState(cipher);
  if (settled !== cipher) {
    setSettled(cipher);
    setStorm(moving);
    setGlyphs(CIPHERS[cipher]!);
  }
  const restless = storm || count !== target;

  // The value opens and closes from its first character to its last.
  useEffect(() => {
    if (count === target) return;
    if (!moving) {
      setCount(target);
      return;
    }
    const step = Math.sign(target - count) * Math.min(2, Math.abs(target - count));
    const timer = setTimeout(() => setCount(count + step), 30);
    return () => clearTimeout(timer);
  }, [count, target, moving]);

  useEffect(() => {
    if (!restless || !moving) return;
    const timer = setInterval(() => setGlyphs(scramble()), 45);
    return () => clearInterval(timer);
  }, [restless, moving]);

  useEffect(() => {
    if (!storm) return;
    const timer = setTimeout(() => {
      setStorm(false);
      setGlyphs(CIPHERS[cipher]!);
    }, 640);
    return () => clearTimeout(timer);
  }, [storm, cipher]);

  return (
    <span
      aria-hidden="true"
      lang="en-US"
      dir="ltr"
      className={cn(
        styles.token,
        tokenBox,
        "transition-colors duration-300",
        TOKENS[look],
        className,
      )}
    >
      <span
        className={cn(
          styles.glyphs,
          look === "name" && styles.whole,
          "min-w-0 flex-1 overflow-hidden",
        )}
      >
        {look === "name" ? NAME : VALUE.slice(0, count) + glyphs.slice(count)}
      </span>
    </span>
  );
}

/** A place with no value in it. */
function Slot() {
  return (
    <span
      aria-hidden="true"
      className={cn(styles.token, tokenBox, "border-dashed border-foreground/25 bg-background")}
    />
  );
}

/** The dots between two places. They light up while something is on its way. */
function Lane({ from, to, flow = false }: { from: number; to: number; flow?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(styles.lane, flow && styles.flow)}
      style={{ insetInlineStart: `${from}%`, insetInlineEnd: `${100 - to}%` }}
    />
  );
}

/** Something on its way along the lane: it arrives, it is taken in, or it is sent back. */
function Flight({
  from,
  to,
  how = "go",
  duration,
  children,
}: {
  from: number;
  to: number;
  how?: "go" | "into" | "back";
  duration?: number;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(styles.flight, styles[how])}
      style={
        {
          "--from": `${from}%`,
          "--to": `${to}%`,
          ...(duration && { "--fly": `${duration}ms` }),
        } as CSSProperties
      }
    >
      {children}
    </span>
  );
}

// How long the ways take. The style sheet holds the same numbers.
const FLY_MS = 620;
const HIT_MS = 380;
const PASS_MS = 900;
const RUN_MS = 2600;

/** The one button of a scene. A ring marks it while it is the thing to press. */
function Action({
  children,
  icon,
  next,
  waiting = false,
  onClick,
}: {
  children: ReactNode;
  /** `run` for a command, `again` when the button starts the scene again. */
  icon?: "run" | "again";
  next: boolean;
  /** Something is on its way. The button keeps the focus, so it is not disabled, but it does nothing. */
  waiting?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-disabled={waiting || undefined}
      onClick={() => waiting || onClick()}
      className={cn(
        "ms-auto inline-flex min-h-11 shrink-0 items-center gap-2 px-4 text-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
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

type RunPhase = "idle" | "flying" | "running" | "stopped";

// Where a value can be read before, during and after a run, from apps/docs/development/runner.mdx.
const RUNS: {
  name: string;
  /** Whether the project folder holds the value encrypted. */
  sealed: boolean;
  results: readonly [before: MessageKey, running: MessageKey, after: MessageKey];
}[] = [
  {
    name: ".env",
    sealed: false,
    results: ["home.envBefore", "home.envRunning", "home.envAfter"],
  },
  {
    name: "relic run",
    sealed: true,
    results: ["home.runBefore", "home.runStart", "home.runAfter"],
  },
];

const RUN_RESULTS: Record<RunPhase, 0 | 1 | 2> = { idle: 0, flying: 1, running: 1, stopped: 2 };

function RunScene() {
  const { t } = useI18n();
  const { moving } = useContext(SceneContext);
  const [run, setRun] = useState(1);
  const [phase, setPhase] = useState<RunPhase>("idle");
  const [ran, setRan] = useState<readonly boolean[]>([false, false]);
  const { sealed, results } = RUNS[run]!;
  const running = phase === "running";
  const busy = phase === "flying" || running;
  const other = 1 - run;
  const choose = (index: number) => {
    setRun(index);
    setPhase("idle");
  };

  // The value takes a moment to get to the command. The command runs for a moment and stops by itself.
  useEffect(() => {
    if (phase !== "flying" && phase !== "running") return;
    const timer = setTimeout(
      () => {
        if (phase === "flying") return setPhase("running");
        setPhase("stopped");
        setRan((current) => current.map((value, index) => value || index === run));
      },
      phase === "running" ? RUN_MS : moving ? FLY_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [phase, moving, run]);

  return (
    <Stage
      columns={2}
      result={t(results[RUN_RESULTS[phase]]!)}
      places={
        <>
          <Place label={t("home.placeFolder")} onPress={() => choose(other)}>
            {/* The sheet in the folder is the file that anyone can read. */}
            <Thing
              name="folder"
              accent={sealed ? "ink" : "red"}
              glow={sealed ? undefined : "red"}
            />
          </Place>
          <Place label={t("home.placeCommand")} onPress={() => busy || setPhase("flying")}>
            <Thing
              name="app"
              accent={running ? "light" : "ink"}
              glow={running ? "ink" : undefined}
              busy={running}
              order={1}
            />
          </Place>
        </>
      }
      lane={
        <>
          <Lane from={at(0, 2)} to={at(1, 2)} flow={phase === "flying"} />
          <Token look={sealed ? "sealed" : "leaked"} />
          <span className="relative grid">
            <Slot />
            {(running || phase === "stopped") && (
              <Token
                look="plain"
                decode={sealed}
                className={cn("absolute inset-0", !running && styles.gone)}
              />
            )}
          </span>
          {phase === "flying" && (
            <Flight from={at(0, 2)} to={at(1, 2)}>
              <Token look={sealed ? "sealed" : "plain"} />
            </Flight>
          )}
        </>
      }
    >
      <div lang="en-US" dir="ltr" className="font-mono text-xs">
        <Choice
          label={t("home.followRun")}
          options={RUNS.map(({ name }) => name)}
          selected={run}
          next={phase === "stopped" && ran[run] && !ran[other] ? other : undefined}
          onSelect={choose}
        />
      </div>
      <Action
        icon="run"
        next={phase === "idle" && !ran[run]}
        waiting={busy}
        onClick={() => setPhase("flying")}
      >
        {t("home.runGo")}
      </Action>
    </Stage>
  );
}

type CommitState = "leak" | "checking" | "blocked" | "fixed" | "passing" | "done";

const COMMIT_RESULTS: Record<CommitState, MessageKey> = {
  leak: "home.commitLeak",
  checking: "home.commitLeak",
  blocked: "home.commitBlocked",
  fixed: "home.commitFixed",
  passing: "home.commitFixed",
  done: "home.commitDone",
};

// The button leads out of a state that waits. A commit on its way ends by itself.
const COMMIT_NEXT: Record<CommitState, CommitState> = {
  leak: "checking",
  checking: "blocked",
  blocked: "fixed",
  fixed: "passing",
  passing: "done",
  done: "leak",
};

function CommitScene() {
  const { t } = useI18n();
  const { moving } = useContext(SceneContext);
  const [state, setState] = useState<CommitState>("leak");
  const leaked = state === "leak" || state === "checking" || state === "blocked";
  const blocked = state === "blocked";
  const busy = state === "checking" || state === "passing";
  const passed = state === "passing" || state === "done";

  useEffect(() => {
    if (!busy) return;
    const duration = state === "checking" ? HIT_MS : PASS_MS;
    const timer = setTimeout(() => setState(COMMIT_NEXT[state]), moving ? duration : 0);
    return () => clearTimeout(timer);
  }, [busy, state, moving]);

  return (
    <Stage
      columns={3}
      result={t(COMMIT_RESULTS[state])}
      places={
        <>
          <Place mono label="billing.ts" onPress={() => busy || setState(COMMIT_NEXT[state])}>
            {/* Line 4 of the file: first the key itself, then its name. */}
            <Thing name="file" accent={leaked ? "red" : "ink"} glow={leaked ? "red" : undefined} />
          </Place>
          <Place mono label="relic guard">
            <Thing
              name={blocked ? "guard-stop" : "guard"}
              accent={blocked ? "red" : "light"}
              glow={blocked ? "red" : undefined}
              reaction={blocked ? "shake" : passed ? "pop" : undefined}
              delay={passed ? PASS_MS / 2 - 80 : 0}
              order={1}
            />
          </Place>
          <Place mono label="main">
            <Thing
              name={state === "done" ? "commits-4" : "commits"}
              accent="light"
              glow={state === "done" ? "ink" : undefined}
              reaction={state === "done" ? "pop" : undefined}
              order={2}
              className={cn(
                "transition-transform duration-500",
                state !== "done" && "translate-x-[11%]",
              )}
            />
          </Place>
        </>
      }
      lane={
        <>
          <Lane from={at(0, 3)} to={at(1, 3)} flow={busy} />
          <Lane from={at(1, 3)} to={at(2, 3)} flow={state === "passing"} />
          <Token
            key={leaked ? "value" : "name"}
            look={leaked ? "leaked" : "name"}
            className={leaked ? undefined : styles.fresh}
          />
          {/* Where the guard looks at what goes by. It shows the masked value that it stopped. */}
          {blocked ? (
            <span
              aria-hidden="true"
              lang="en-US"
              dir="ltr"
              className={cn(
                styles.arrive,
                tokenBox,
                "relative border-(--leak) bg-[color-mix(in_oklab,var(--leak)_20%,var(--background))] text-red-800 dark:text-red-200",
              )}
            >
              sk********
            </span>
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                styles.gate,
                "relative size-2.5 border",
                passed
                  ? "border-electric-ink bg-electric-ink"
                  : "border-foreground/40 bg-background",
              )}
              style={{ transitionDelay: state === "passing" ? `${PASS_MS / 2 - 80}ms` : undefined }}
            />
          )}
          {state === "done" ? <Token look="name" /> : <Slot />}
          {(state === "checking" || blocked) && (
            <Flight how="back" from={at(0, 3)} to={34}>
              <Token look="leaked" />
            </Flight>
          )}
          {state === "passing" && (
            <Flight from={at(0, 3)} to={at(2, 3)} duration={PASS_MS}>
              <Token look="name" />
            </Flight>
          )}
        </>
      }
    >
      {/* Line 4 of src/billing.ts as the editor shows it. On a narrow screen it has a row to itself. */}
      <div className="flex min-w-0 max-sm:basis-full">
        <code
          lang="en-US"
          dir="ltr"
          className={cn(
            "min-w-0 truncate px-3 py-2.5 font-mono text-xs transition-colors sm:text-[13px]",
            leaked ? "bg-(--leak)/15" : "bg-electric-ink/10",
          )}
        >
          <span aria-hidden="true" className="me-3 text-foreground/40 select-none">
            4
          </span>
          {leaked ? `"${VALUE}",` : `process.env.${NAME}!,`}
        </code>
      </div>
      <Action
        icon={state === "done" ? "again" : blocked ? undefined : "run"}
        next={!busy && state !== "done"}
        waiting={busy}
        onClick={() => setState(COMMIT_NEXT[state])}
      >
        {blocked ? (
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
const REMOVED = "noah@example.com";

interface Attempt {
  who: number;
  /** A number of its own for each try, so that the same key can be tried twice. */
  round: number;
  fits: boolean;
  landed: boolean;
}

function ShareScene() {
  const { t } = useI18n();
  const { moving } = useContext(SceneContext);
  const [removed, setRemoved] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  // The last key that got to the project. The sentence stays while the next one is on its way.
  const [last, setLast] = useState<Pick<Attempt, "who" | "fits"> | null>(null);
  const [tried, setTried] = useState<readonly boolean[]>([false, false]);
  const [beat, setBeat] = useState(0);
  const flying = attempt !== null && !attempt.landed;
  const open = Boolean(attempt?.landed && attempt.fits);
  const refused = Boolean(attempt?.landed && !attempt.fits);
  // Removing Noah gives the project a new key. Noah keeps the old one.
  const versions = [3, removed ? 4 : 3];
  // After the removal, the old key is the one to try first.
  const next = removed ? tried.indexOf(false) : -1;

  useEffect(() => {
    if (!attempt || attempt.landed) return;
    const timer = setTimeout(
      () => {
        setAttempt({ ...attempt, landed: true });
        setLast(attempt);
        setBeat((current) => current + 1);
      },
      moving ? HIT_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [attempt, moving]);

  const tryKey = (who: number) => {
    setAttempt({
      who,
      round: (attempt?.round ?? 0) + 1,
      fits: !removed || who !== 0,
      landed: false,
    });
    if (removed) setTried((current) => current.map((value, index) => value || index === who));
  };

  const keyChip = (who: number) => (
    <span
      key={`${who}-${versions[who]}`}
      aria-hidden="true"
      className={cn(
        "relative inline-flex h-7 items-center border bg-background px-2 text-xs whitespace-nowrap",
        removed && who === 0
          ? "border-foreground/20 text-foreground/45"
          : "border-foreground/40 text-foreground/85",
        versions[who]! > 3 && styles.fresh,
      )}
    >
      {t("home.shareKey", { version: versions[who]! })}
    </span>
  );

  const keyOf = (who: number) => {
    const old = removed && who === 0;
    return (
      <button
        type="button"
        aria-label={`${t("home.shareTry")}: ${PEOPLE[who]}, ${t("home.shareKey", { version: versions[who]! })}`}
        onClick={() => tryKey(who)}
        className={cn(
          place,
          "group justify-self-center border-foreground/15 bg-muted/25 transition-colors hover:border-foreground/45 hover:bg-muted/60",
          focusRing,
          next === who && styles.next,
        )}
      >
        <Thing
          name={versions[who]! > 3 ? "key-cut" : "key"}
          tone={old ? "mute" : "ink"}
          reaction={attempt?.who === who ? "turn" : undefined}
          beat={attempt?.round}
          order={who * 2}
          className="transition-transform duration-200 group-hover:-translate-y-1 group-active:translate-y-0"
        />
        <span
          dir="ltr"
          className={cn(placeLabel, old ? "text-foreground/45 line-through" : "text-foreground/85")}
        >
          {PEOPLE[who]}
        </span>
      </button>
    );
  };

  const result = () => {
    if (last) return t(last.fits ? "home.shareFits" : "home.shareOld", { name: PEOPLE[last.who]! });
    return removed ? t("home.shareAfter", { name: PEOPLE[0] }) : t("home.shareBefore");
  };

  return (
    <Stage
      columns={3}
      result={result()}
      places={
        <>
          {keyOf(0)}
          <Place label={t("settings.project")}>
            <Thing
              name={open ? "chest-open" : "chest"}
              accent="light"
              glow={open ? "ink" : refused ? "red" : undefined}
              reaction={refused ? "shake" : open || removed ? "pop" : undefined}
              beat={beat}
              order={1}
            />
          </Place>
          {keyOf(1)}
        </>
      }
      lane={
        <>
          <Lane from={at(0, 3)} to={at(1, 3)} flow={flying && attempt.who === 0} />
          <Lane from={at(1, 3)} to={at(2, 3)} flow={flying && attempt.who === 1} />
          {keyChip(0)}
          {/* The value under the project key. A new key gives it a new ciphertext. */}
          <Token
            look={open ? "plain" : "sealed"}
            cipher={removed ? 1 : 0}
            className={cn("relative", refused && styles.refused)}
          />
          {keyChip(1)}
          {attempt && (
            <Flight
              key={attempt.round}
              how={attempt.fits ? "into" : "back"}
              from={at(attempt.who * 2, 3)}
              to={attempt.who === 0 ? 30 : 70}
            >
              {keyChip(attempt.who)}
            </Flight>
          )}
        </>
      }
    >
      {/* The command that removes someone, and what it prints. */}
      <code
        lang="en-US"
        dir="ltr"
        className="flex min-w-0 flex-1 basis-56 items-center px-3 py-1.5 font-mono text-[11px] leading-relaxed text-foreground/85 max-sm:min-h-[calc(2lh+0.75rem)] max-sm:basis-full sm:text-xs"
      >
        <span>
          <span
            aria-hidden="true"
            className={cn("select-none", removed ? "text-ink" : "opacity-45")}
          >
            {removed ? "✔ " : "$ "}
          </span>
          {removed
            ? `Removed ${REMOVED} and rotated the project key`
            : `relic member remove ${REMOVED}`}
        </span>
      </code>
      <Action
        icon={removed ? "again" : undefined}
        next={!removed}
        onClick={() => {
          setRemoved(!removed);
          setAttempt(null);
          setLast(null);
          setTried([false, false]);
          setBeat((current) => current + 1);
        }}
      >
        {removed ? t("common.retry") : t("home.shareRemove", { name: PEOPLE[0] })}
      </Action>
    </Stage>
  );
}
