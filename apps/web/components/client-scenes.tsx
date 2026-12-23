import { cn } from "@repo/ui/lib/utils";
import {
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  type LucideIcon,
  Search,
  UserRound,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import styles from "./client-scenes.module.css";
import { Frame } from "./scene";

// Each scene copies the real client: names, order, and messages come from apps/docs and the apps.

const muted = "text-foreground/55";
const field = "border border-border bg-muted/30 px-3 py-2";
const raised =
  "border border-foreground/15 bg-background shadow-[0_24px_60px_-24px_rgb(0_0_0/0.5)]";

const at = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

/** Shows `before`, then changes to `after`. */
function Swap({
  before,
  after,
  time,
  className,
}: {
  before: ReactNode;
  after: ReactNode;
  time: number;
  className?: string;
}) {
  return (
    <span className={cn(styles.swap, className)} style={at(time)}>
      <span>{before}</span>
      <span>{after}</span>
    </span>
  );
}

const SECRETS = [
  ["DATABASE_URL", "12d", muted],
  ["REDIS_URL", "~ 80d", "text-amber-700 dark:text-amber-400"],
  ["SESSION_SECRET", "3d", muted],
  ["STRIPE_SECRET_KEY", "! 120d", "text-red-700 dark:text-red-400"],
] as const;

export function TerminalScene() {
  return (
    <Frame title="relic" className="h-full">
      <div className="flex flex-1 flex-col justify-center font-mono text-[13px] sm:text-base">
        <p className="mx-5 flex justify-between gap-4 border-b border-border pb-4 sm:mx-10">
          <span className="truncate">
            <span className="text-ink">relic</span>
            <span className={muted}> / shop / </span>
            <b className="font-medium">development</b>
          </span>
          <span className="shrink-0 text-green-700 dark:text-green-400">● owned</span>
        </p>
        <ul className="relative my-3">
          <li
            aria-hidden="true"
            className={cn(
              styles.step,
              "absolute inset-x-0 top-2/4 h-1/4 border-s-2 border-electric-ink bg-electric-ink/10",
            )}
          />
          {SECRETS.map(([name, age, tone], index) => (
            <li key={name} className="relative flex h-11 items-center gap-4 px-5 sm:h-12 sm:px-10">
              <span className="flex-1 truncate">{name}</span>
              <span className="hidden text-foreground/40 sm:block">
                {index === 2 ? (
                  <Swap
                    time={2.4}
                    className="text-end"
                    before="••••••••••••"
                    after={<span className="text-ink">example-session-7f3a</span>}
                  />
                ) : (
                  "••••••••••••"
                )}
              </span>
              <span className={cn("w-16 text-end", tone)}>{age}</span>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}

export function CommandScene() {
  const prompt = <span className="me-3 text-ink select-none">$</span>;
  return (
    <Frame title="~/shop" className="h-full">
      <div className="flex flex-1 flex-col justify-center gap-5 px-5 py-6 font-mono text-[13px] leading-6">
        <div>
          <p>
            {prompt}
            relic check -e development
          </p>
          <p className={muted}>Required keys from .env.example</p>
          <p>
            <span className="text-green-700 dark:text-green-400">✓</span> 4/4 required keys present
          </p>
        </div>
        <div>
          <p>
            {prompt}
            <span className={cn(styles.type, "inline-block")} style={at(0.8)}>
              relic run -e development -- npm test
            </span>
          </p>
          <div className={styles.pop} style={at(1.9)}>
            <p className="text-green-700 dark:text-green-400">✔ Injected 4 secrets</p>
            <p className={muted}>Tests: 24 passed, 24 total</p>
          </div>
        </div>
      </div>
    </Frame>
  );
}

export function EditorScene() {
  const keyword = (text: string) => <span className="text-ink">{text}</span>;
  const lines: ReactNode[] = [
    <>
      {keyword("import")} {"{ createClient }"} {keyword("from")} &quot;redis&quot;;
    </>,
    "",
    <>
      {keyword("export const")} cache = createClient({"{"}
    </>,
    <>
      {"  "}url: process.env.
      <span className="relative inline-block">
        REDIS_URL
        <span
          className={cn(
            styles.draw,
            "absolute inset-0 text-transparent underline decoration-amber-500 decoration-wavy underline-offset-4",
          )}
        >
          REDIS_URL
        </span>
      </span>
      ,
    </>,
    "});",
  ];
  return (
    <Frame title="cache.ts — shop" className="h-full">
      <div className="relative flex-1 overflow-hidden py-6 font-mono text-[13px] leading-8 sm:py-10 sm:text-base sm:leading-9">
        {lines.map((line, index) => (
          <div key={index} className={cn("flex whitespace-pre", index === 3 && "bg-muted/60")}>
            <span className="w-10 shrink-0 pe-4 text-end text-foreground/40 sm:w-20 sm:pe-8">
              {index + 1}
            </span>
            <span className={cn(index === 3 && "h-8 sm:h-9")}>{line}</span>
          </div>
        ))}
        <p
          style={at(1.2)}
          className={cn(
            styles.pop,
            raised,
            "absolute start-6 end-4 top-[9.75rem] px-4 py-3 font-sans text-sm leading-5 whitespace-normal sm:start-40 sm:end-auto sm:top-[12rem] sm:max-w-[25rem]",
          )}
        >
          &quot;REDIS_URL&quot; is not a secret in the Relic &quot;development&quot; environment.
        </p>
      </div>
      <div className="flex h-9 items-center gap-5 bg-electric-ink px-4 text-xs text-white">
        <span className="flex items-center gap-1.5">
          <LockKeyhole className="size-3" /> development
        </span>
      </div>
    </Frame>
  );
}

export function WebScene() {
  return (
    <Frame title="withrelic.com" className="@container h-full">
      <div className="grid flex-1 @xl:grid-cols-[11rem_minmax(0,1fr)]">
        <ul className="hidden border-e border-border py-3 text-sm @xl:block">
          {["development", "staging", "production"].map((name, index) => (
            <li
              key={name}
              className={cn(
                "border-s-2 px-5 py-2.5",
                index === 0
                  ? "border-electric-ink bg-electric-ink/10 text-ink"
                  : "border-transparent text-foreground/60",
              )}
            >
              {name}
            </li>
          ))}
        </ul>
        <ul className="grid grid-rows-5 divide-y divide-border">
          {["DATABASE_URL", "REDIS_URL", "SESSION_SECRET", "STRIPE_SECRET_KEY", "SENTRY_DSN"].map(
            (name, index) => (
              <li
                key={name}
                className="flex items-center justify-between gap-4 px-5 font-mono text-[13px] sm:px-7 sm:text-sm"
              >
                {name}
                {index === 0 ? (
                  <span className="flex items-center gap-4 text-ink">
                    <span className="@max-md:hidden">
                      <Swap
                        time={1.4}
                        className="text-end"
                        before={<span className="text-foreground/40">••••••••••••</span>}
                        after="postgres://app@localhost/shop"
                      />
                    </span>
                    <span className={styles.press} style={at(1.15)}>
                      <Swap
                        time={1.4}
                        before={<Eye className="size-4" />}
                        after={<EyeOff className="size-4" />}
                      />
                    </span>
                  </span>
                ) : (
                  <span className="flex items-center gap-4 text-foreground/40">
                    <span className="@max-md:hidden">••••••••••••</span>
                    <Eye className="size-4" />
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      </div>
    </Frame>
  );
}

export function ChromeScene() {
  return (
    <Frame title="dashboard.stripe.com" className="h-full">
      <div className="relative flex-1 p-5 sm:p-10">
        <div className="max-w-md space-y-4">
          <div className="h-5 w-40 bg-muted" />
          <div className="h-3 w-72 max-w-full bg-muted/70" />
          <div className="mt-8 h-20 border border-border bg-muted/30" />
          <div className="h-20 border border-border bg-muted/30" />
        </div>
        <div
          style={at(0.4)}
          className={cn(
            styles.pop,
            raised,
            "absolute end-4 top-4 w-[min(21rem,calc(100%-2rem))] space-y-4 p-5 text-sm sm:end-10",
          )}
        >
          <div className="grid grid-cols-2 border border-border text-center">
            <span className="bg-foreground py-1.5 text-background">Save</span>
            <span className="py-1.5 text-foreground/60">Fill</span>
          </div>
          <p className={field}>Stripe sandbox</p>
          <p className={cn(field, "flex items-center justify-between")}>
            <span className={styles.type} style={at(1.1)}>
              ••••••••••••••••
            </span>
            <Eye className="size-4 text-foreground/60" />
          </p>
          <p
            style={at(2.4)}
            className={cn(
              styles.press,
              "bg-foreground py-2.5 text-center font-medium text-background",
            )}
          >
            <Swap time={2.6} before="Save to vault" after="✓ Saved “Stripe sandbox” to Relic." />
          </p>
        </div>
      </div>
    </Frame>
  );
}

export function MenuBarScene() {
  const items: [LucideIcon, string, string][] = [
    [KeyRound, "Stripe live", "Due in 2 wk."],
    [KeyRound, "OpenAI API", ""],
    [UserRound, "GitHub", ""],
    [KeyRound, "Vercel deploy token", ""],
  ];
  return (
    <div className="flex h-full items-center justify-center">
      <Frame className="w-full max-w-[34rem]">
        <p className="flex items-center gap-3 border-b border-border px-5 py-4 text-foreground/55">
          <Search className="size-4" /> Search credentials
        </p>
        <ul className="relative">
          <li
            aria-hidden="true"
            className={cn(
              styles.step,
              "absolute inset-x-0 top-2/4 h-1/4 border-s-2 border-electric-ink bg-electric-ink/10",
            )}
          />
          {items.map(([Icon, name, note]) => (
            <li key={name} className="relative flex h-14 items-center gap-4 px-5">
              <Icon className="size-4 text-ink" />
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              <span className="text-xs text-amber-700 dark:text-amber-400">{note}</span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between gap-4 border-t border-border px-5 py-3 text-xs text-foreground/60">
          <span>7 items</span>
          <span>↩ Copy Ref</span>
        </p>
      </Frame>
    </div>
  );
}
