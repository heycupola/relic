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
import { StageField } from "./stage-field";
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
      (entries) => {
        // A fast scroll can cross both thresholds before the page hears of the first one.
        setVisible(Boolean(entries.at(-1)?.isIntersecting));
        if (entries.some((entry) => entry.intersectionRatio >= 0.4)) {
          setNudge((count) => count || 1);
        }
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
            "relative min-h-16 flex-1 basis-0 max-sm:flex max-sm:flex-col border-b border-border bg-muted/40 px-3 py-3 text-start text-[13px] leading-snug not-first:border-s hover:bg-muted/70 sm:px-8 sm:text-[0.9375rem] lg:first:ps-12",
            "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-electric-ink before:opacity-0 before:transition-opacity",
            "aria-selected:border-b-transparent aria-selected:bg-transparent aria-selected:before:opacity-100 aria-selected:hover:bg-transparent",
          )}
        />
        {/* The scenes share one cell and its three rows: the stage, the sentence, and what to press.
            The rows keep their height when the tab changes, so the objects, the line and the button stay where they are. */}
        <div
          ref={panel}
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${selected}`}
          className="grid grid-cols-1 grid-rows-[auto_auto_auto]"
        >
          {SCENES.map(({ title, Scene }, index) => (
            <div
              key={title}
              // A scene that is not shown takes no focus, even in the moment before it is hidden.
              inert={selected !== index}
              className={cn(
                "col-start-1 row-span-3 row-start-1 grid min-w-0 grid-rows-subgrid",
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

/** How far along the lane a place stands, in percent. Every scene has three places. */
const at = (index: number) => ((index + 0.5) / 3) * 100;

/** What a scene is about, beside the button. On a narrow screen it has a row to itself below it. */
const detail = "flex min-h-11.5 min-w-0 items-center max-sm:basis-full";

/**
 * A scene from top to bottom: three places on a floor of dots, the lane a value moves along, and a
 * strip with what the scene shows and what to press.
 */
function Stage({
  state,
  places,
  lane,
  result,
  results,
  children,
}: {
  /** A name for what the scene shows now. The floor looks at the stage again when it changes. */
  state: string;
  /** One place for each third of the stage. */
  places: ReactNode;
  /** What stands under each place, and whatever is on its way between them. */
  lane: ReactNode;
  result: string;
  /** Every sentence the scene can show. The strip is as tall as the longest of them needs. */
  results: readonly string[];
  /** What the scene is about, and the button. */
  children: ReactNode;
}) {
  const { shown, nudge } = useContext(SceneContext);

  return (
    <div
      data-stage={state}
      className={cn(styles.stage, "row-span-3 grid min-w-0 grid-rows-subgrid")}
    >
      <div className="relative flex flex-col justify-center overflow-hidden pt-7 pb-8 sm:pt-10 sm:pb-11">
        <StageField state={state} sweep={nudge} paused={!shown} />
        <div className="relative grid grid-cols-3">{places}</div>
        <div className="relative isolate mt-2 grid h-8 grid-cols-3 items-center justify-items-center sm:mt-3">
          {lane}
        </div>
      </div>
      <div className="row-span-2 grid min-w-0 grid-rows-subgrid gap-x-10 border-t border-border px-5 py-4 sm:px-8 lg:flex lg:items-center lg:justify-between lg:px-12">
        {/* The sentences share one cell, so the strip keeps its height when the sentence changes. */}
        <div className="grid min-w-0 pb-3 text-[0.9375rem] leading-relaxed text-pretty lg:max-w-lg lg:flex-1 lg:items-center lg:pb-0">
          {results.map(
            (text) =>
              text !== result && (
                <p key={text} aria-hidden="true" className="invisible col-start-1 row-start-1">
                  {text}
                </p>
              ),
          )}
          <p aria-live="polite" className="col-start-1 row-start-1">
            {result}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:content-start lg:shrink-0 lg:justify-end">
          {children}
        </div>
      </div>
    </div>
  );
}

// A place has the same box whether it can be pressed or not, so the objects stand in one row.
const place = "flex min-w-0 flex-col items-center border px-0.5 pt-1 pb-1.5 sm:px-2";
const placeLabel = "mt-1 max-w-full truncate px-1 text-[13px] leading-5 sm:mt-2";

/** Somewhere a value can be: an object, and its name below it. */
function Place({
  label,
  mono = false,
  off = false,
  onPress,
  children,
}: {
  label: string;
  /** For a name that is written the same in every language, such as a file name. */
  mono?: boolean;
  /** The place has no part in what happens now. */
  off?: boolean;
  /** A shortcut for the pointer. A button in the strip does the same for everyone. */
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
        data-clear=""
        {...(mono && { lang: "en-US", dir: "ltr" })}
        className={cn(
          placeLabel,
          "transition-colors duration-300",
          off ? "text-foreground/40 line-through" : "text-foreground/70",
          mono && "font-mono text-xs leading-5",
        )}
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
  /** The floor lights up around the object. */
  halo?: "ink" | "red";
  /** The object sways while it has something to do, and its halo sends out ripples. */
  busy?: boolean;
  /** A new number sends one wide ripple from the object over the whole floor. */
  wave?: number;
  /** How the object answers what just happened. A new `beat` plays the same answer again. */
  reaction?: keyof typeof REACTIONS;
  beat?: number;
  /** Milliseconds before the object answers. */
  delay?: number;
  /** Its place in the row, from 0. Each object sways as the light that crosses the floor gets to it. */
  order?: number;
  /** The object stands in a box of its own, so the floor leaves it alone while nothing happens. */
  boxed?: boolean;
  className?: string;
}

/** An object of a scene. */
function Thing({
  name,
  tone,
  accent,
  halo,
  busy = false,
  wave,
  reaction,
  beat,
  delay = 0,
  order = 0,
  boxed = false,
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
    <span
      data-halo={halo ?? ""}
      data-wave={wave}
      {...(busy && { "data-live": "" })}
      {...(!boxed && { "data-pad": "" })}
      className={cn("relative block size-24 sm:size-36 lg:size-44", className)}
    >
      <span ref={ref} className="relative block size-full">
        <SwayObject
          name={name}
          tone={tone}
          accent={accent}
          swaying={busy}
          nudge={nudge}
          delay={90 + order * 310}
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

// The colour of the wake that a value leaves on the floor.
const WAKES: Record<TokenLook, string> = { sealed: "ink", plain: "", leaked: "red", name: "" };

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
function Slot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        styles.token,
        tokenBox,
        "border-dashed border-foreground/25 bg-background transition-opacity duration-300",
        className,
      )}
    />
  );
}

/** The way between two places. The floor draws its dots. */
function Lane({ from, to }: { from: number; to: number }) {
  return (
    <span
      data-lane=""
      aria-hidden="true"
      className={styles.lane}
      style={{ insetInlineStart: `${from}%`, insetInlineEnd: `${100 - to}%` }}
    />
  );
}

/** A value on its way along the lane: it arrives, it is taken in, or it is sent back. */
function Flight({
  from,
  to,
  look,
  how = "go",
  duration,
  children,
}: {
  from: number;
  to: number;
  /** How the value looks on its way. The floor lights up behind it in the same colour. */
  look: TokenLook;
  how?: "go" | "into" | "back";
  duration?: number;
  children?: ReactNode;
}) {
  return (
    <span
      data-flight={WAKES[look]}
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
      {children ?? <Token look={look} />}
    </span>
  );
}

// How long the ways take. The style sheet holds the same numbers.
const FLY_MS = 620;
const HIT_MS = 380;
const PASS_MS = 900;
const OPEN_MS = 620;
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
      data-action=""
      aria-disabled={waiting || undefined}
      onClick={() => waiting || onClick()}
      className={cn(
        "ms-auto inline-flex min-h-11 shrink-0 items-center max-sm:order-first max-sm:w-full max-sm:justify-center gap-2 px-4 text-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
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
    <div
      role="group"
      aria-label={label}
      className="flex border border-foreground/20 text-sm max-sm:w-full"
    >
      {options.map((option, index) => (
        <button
          key={index}
          type="button"
          aria-pressed={selected === index}
          onClick={() => onSelect(index)}
          className={cn(
            "min-h-11 px-4 max-sm:flex-1 text-foreground/65 transition-colors hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background max-sm:aria-pressed:bg-muted max-sm:aria-pressed:text-foreground",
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

/**
 * `fetch`: the encrypted value goes to Relic. `open`: Relic decrypts it. `pass`: the value goes on
 * to the command.
 */
type RunPhase = "idle" | "fetch" | "open" | "pass" | "running" | "stopped";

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

const RUN_RESULTS: Record<RunPhase, 0 | 1 | 2> = {
  idle: 0,
  fetch: 1,
  open: 1,
  pass: 1,
  running: 1,
  stopped: 2,
};

// One step leads to the next by itself. The last one waits for the reader.
const RUN_NEXT: Partial<Record<RunPhase, RunPhase>> = {
  fetch: "open",
  open: "pass",
  pass: "running",
  running: "stopped",
};

function RunScene() {
  const { t } = useI18n();
  const { moving } = useContext(SceneContext);
  const [run, setRun] = useState(1);
  const [phase, setPhase] = useState<RunPhase>("idle");
  const [ran, setRan] = useState<readonly boolean[]>([false, false]);
  const { sealed, results } = RUNS[run]!;
  const running = phase === "running";
  const busy = phase !== "idle" && phase !== "stopped";
  const other = 1 - run;
  const choose = (index: number) => {
    setRun(index);
    setPhase("idle");
  };
  // A plain file is read where it lies. Relic has to open the value first.
  const start = () => setPhase(sealed ? "fetch" : "pass");

  useEffect(() => {
    const next = RUN_NEXT[phase];
    if (!next) return;
    const duration =
      phase === "running"
        ? RUN_MS
        : !moving
          ? 0
          : phase === "open"
            ? OPEN_MS
            : phase === "pass" && !sealed
              ? PASS_MS
              : FLY_MS;
    const timer = setTimeout(() => {
      setPhase(next);
      if (next === "stopped") {
        setRan((current) => current.map((value, index) => value || index === run));
      }
    }, duration);
    return () => clearTimeout(timer);
  }, [phase, moving, run, sealed]);

  return (
    <Stage
      state={`${run} ${phase}`}
      result={t(results[RUN_RESULTS[phase]]!)}
      results={RUNS.flatMap((item) => item.results.map((key) => t(key)))}
      places={
        <>
          <Place label={t("home.placeFolder")}>
            {/* The sheet in the folder is the file that anyone can read. */}
            <Thing
              name="folder"
              accent={sealed ? "ink" : "red"}
              halo={sealed ? undefined : "red"}
            />
          </Place>
          {/* Relic stands between the folder and the command. With a plain file, nothing does. */}
          <Place mono label="relic run" off={!sealed} onPress={() => choose(other)}>
            <Thing
              name="relic"
              tone={!sealed ? "mute" : phase === "open" ? "light" : "ink"}
              halo={phase === "open" ? "ink" : undefined}
              reaction={phase === "open" ? "pop" : undefined}
              order={1}
            />
          </Place>
          <Place label={t("home.placeCommand")} onPress={() => busy || start()}>
            <Thing
              name="app"
              accent={running ? "light" : "ink"}
              halo={running ? "ink" : undefined}
              busy={running}
              order={2}
            />
          </Place>
        </>
      }
      lane={
        <>
          <Lane from={at(0)} to={at(1)} />
          <Lane from={at(1)} to={at(2)} />
          <Token look={sealed ? "sealed" : "leaked"} />
          <span className="relative grid">
            <Slot className={sealed ? undefined : "opacity-0"} />
            {phase === "open" && <Token look="plain" decode className="absolute inset-0" />}
          </span>
          <span className="relative grid">
            <Slot />
            {(running || phase === "stopped") && (
              <Token look="plain" className={cn("absolute inset-0", !running && styles.gone)} />
            )}
          </span>
          {phase === "fetch" && <Flight look="sealed" from={at(0)} to={at(1)} />}
          {phase === "pass" && (
            <Flight
              look="plain"
              from={at(sealed ? 1 : 0)}
              to={at(2)}
              duration={sealed ? undefined : PASS_MS}
            />
          )}
        </>
      }
    >
      <div lang="en-US" dir="ltr" className={cn(detail, "font-mono text-xs")}>
        <Choice
          label={t("home.followRun")}
          options={RUNS.map(({ name }) => name)}
          selected={run}
          next={phase === "stopped" && ran[run] && !ran[other] ? other : undefined}
          onSelect={choose}
        />
      </div>
      <Action icon="run" next={phase === "idle" && !ran[run]} waiting={busy} onClick={start}>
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
      state={state}
      result={t(COMMIT_RESULTS[state])}
      results={[...new Set(Object.values(COMMIT_RESULTS))].map((key) => t(key))}
      places={
        <>
          <Place mono label="billing.ts" onPress={() => busy || setState(COMMIT_NEXT[state])}>
            {/* Line 4 of the file: first the key itself, then its name. */}
            <Thing name="file" accent={leaked ? "red" : "ink"} halo={leaked ? "red" : undefined} />
          </Place>
          <Place mono label="relic guard">
            <Thing
              name={blocked ? "guard-stop" : "guard"}
              accent={blocked ? "red" : "light"}
              halo={blocked ? "red" : undefined}
              reaction={blocked ? "shake" : passed ? "pop" : undefined}
              delay={passed ? PASS_MS / 2 - 80 : 0}
              order={1}
            />
          </Place>
          <Place mono label="main">
            <Thing
              name={state === "done" ? "commits-4" : "commits"}
              accent="light"
              halo={state === "done" ? "ink" : undefined}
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
          <Lane from={at(0)} to={at(1)} />
          <Lane from={at(1)} to={at(2)} />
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
            <Flight look="leaked" how="back" from={at(0)} to={at(1) - 16} />
          )}
          {state === "passing" && <Flight look="name" from={at(0)} to={at(2)} duration={PASS_MS} />}
        </>
      }
    >
      {/* Line 4 of src/billing.ts as the editor shows it. */}
      <div className={detail}>
        <code
          lang="en-US"
          dir="ltr"
          className={cn(
            "min-w-0 truncate px-3 py-2.5 font-mono text-xs transition-colors max-sm:flex-1 max-sm:py-3.5 sm:text-[13px]",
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
  // How many times the project got a new key.
  const [rotations, setRotations] = useState(0);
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
        data-key=""
        aria-label={`${t("home.shareTry")}: ${PEOPLE[who]}, ${t("home.shareKey", { version: versions[who]! })}`}
        onClick={() => tryKey(who)}
        className={cn(
          place,
          "group justify-self-center border-foreground/15 bg-background/70 transition-colors hover:border-foreground/45 hover:bg-muted/60",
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
          boxed
          className="transition-transform duration-200 group-hover:-translate-y-1 group-active:translate-y-0"
        />
        <span
          data-clear=""
          dir="ltr"
          className={cn(placeLabel, old ? "text-foreground/45 line-through" : "text-foreground/85")}
        >
          {PEOPLE[who]}
        </span>
      </button>
    );
  };

  const fits = (who: number) => t("home.shareFits", { name: PEOPLE[who]! });
  const old = t("home.shareOld", { name: PEOPLE[0] });
  const after = t("home.shareAfter", { name: PEOPLE[0] });
  const result = () => {
    if (last) return last.fits ? fits(last.who) : old;
    return removed ? after : t("home.shareBefore");
  };

  return (
    <Stage
      state={`${removed} ${attempt?.round ?? 0} ${attempt?.landed ?? ""} ${rotations}`}
      result={result()}
      results={[t("home.shareBefore"), after, fits(0), fits(1), old]}
      places={
        <>
          {keyOf(0)}
          <Place label={t("settings.project")}>
            <Thing
              name={open ? "chest-open" : "chest"}
              accent="light"
              halo={open ? "ink" : refused ? "red" : undefined}
              wave={rotations}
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
          <Lane from={at(0)} to={at(1)} />
          <Lane from={at(1)} to={at(2)} />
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
              look="name"
              how={attempt.fits ? "into" : "back"}
              from={at(attempt.who * 2)}
              to={at(1) + (attempt.who === 0 ? -17 : 17)}
            >
              {keyChip(attempt.who)}
            </Flight>
          )}
        </>
      }
    >
      {/* The command that removes someone, and what it prints. Both share one cell, which has a row to itself on a narrow screen. */}
      <code
        lang="en-US"
        dir="ltr"
        className="grid min-h-11.5 min-w-0 flex-1 basis-full items-center px-3 py-1.5 max-sm:bg-muted font-mono text-[11px] leading-relaxed text-foreground/85 sm:basis-56 sm:text-xs lg:max-w-[20rem] lg:flex-none lg:basis-auto"
      >
        {[`relic member remove ${REMOVED}`, `Removed ${REMOVED} and rotated the project key`].map(
          (line, index) => (
            <span
              key={line}
              aria-hidden={removed !== Boolean(index) || undefined}
              className={cn("col-start-1 row-start-1", removed !== Boolean(index) && "invisible")}
            >
              <span
                aria-hidden="true"
                className={cn("select-none", index ? "text-ink" : "opacity-45")}
              >
                {index ? "✔ " : "$ "}
              </span>
              {line}
            </span>
          ),
        )}
      </code>
      <Action
        icon={removed ? "again" : undefined}
        next={!removed}
        onClick={() => {
          if (!removed) setRotations((count) => count + 1);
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
