import { cn } from "@repo/ui/lib/utils";
import { Eye, KeyRound, LockKeyhole, Search, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Window } from "./window";

// Each scene copies the real client: names, order, and messages come from apps/docs and the apps.

const violet = "text-[var(--brand-violet-300)]";

function Keycap({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-sans text-[11px] text-white/80 shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]">
      {children}
    </kbd>
  );
}

export function TerminalScene() {
  const rows = [
    ["DATABASE_URL", "12d", "text-white/45"],
    ["REDIS_URL", "~ 80d", "text-yellow-300/90"],
    ["SESSION_SECRET", "3d", "text-white/45"],
    ["STRIPE_SECRET_KEY", "! 120d", "text-red-400"],
  ] as const;
  return (
    <Window title="relic" className="h-full">
      <div className="grid flex-1 place-items-center p-3 font-mono text-[12px] leading-6 sm:text-sm sm:leading-7">
        <div className="w-full max-w-[38rem] bg-[#171329] px-4 py-5 sm:px-8 sm:py-7">
          <p className="flex justify-between gap-4">
            <span className="truncate">
              <span className={violet}>relic</span>
              <span className="text-white/40"> / shop / </span>
              <b>development</b>
            </span>
            <span className="shrink-0 text-emerald-300">● owned</span>
          </p>
          <ul className="mt-6">
            {rows.map(([name, age, tone], index) => (
              <li key={name} className="flex gap-3">
                <span className={cn("w-2", violet)}>{index === 0 ? "›" : ""}</span>
                <span className={cn("flex-1 truncate", index > 0 && "text-white/60")}>{name}</span>
                <span className="hidden text-white/30 sm:inline">••••••••••••</span>
                <span className={cn("w-14 text-end", tone)}>{age}</span>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-white/40">Collaborators [2]</p>
          <p className="mt-6 text-white/50">
            <span className={violet}>[n]</span> create <span className={violet}>[v]</span> show{" "}
            <span className={violet}>[y]</span> copy <span className={violet}>[?]</span> help
          </p>
        </div>
      </div>
    </Window>
  );
}

export function EditorScene() {
  const keyword = "text-[var(--brand-violet-400)]";
  const lines: ReactNode[] = [
    <>
      <i className={keyword}>import</i> {"{ createClient }"} <i className={keyword}>from</i>{" "}
      <span className="text-emerald-200/80">&quot;redis&quot;</span>;
    </>,
    "",
    <>
      <i className={keyword}>export const</i> database = connect(process.env.DATABASE_URL);
    </>,
    <>
      <i className={keyword}>export const</i> cache = createClient({"{"}
    </>,
    <>
      {"  "}url: process.env.
      <span className="underline decoration-yellow-300 decoration-wavy underline-offset-4">
        REDIS_URL
      </span>
      ,
    </>,
    "});",
    "",
    <>
      <i className={keyword}>await</i> cache.connect();
    </>,
  ];
  return (
    <Window title="cache.ts — shop" className="h-full">
      <div className="relative flex-1 overflow-hidden py-5 font-mono text-[12px] leading-7 sm:py-7 sm:text-sm sm:leading-8">
        {lines.map((line, index) => (
          <div key={index} className={cn("flex whitespace-pre", index === 4 && "bg-white/[0.05]")}>
            <span className="w-10 shrink-0 pe-4 text-end text-white/25 sm:w-16 sm:pe-6">
              {index + 1}
            </span>
            <span>{line}</span>
          </div>
        ))}
        <p className="absolute start-6 top-[13.5rem] max-w-[34rem] rounded-lg bg-[#241d43] px-4 py-3 font-sans text-[13px] leading-5 whitespace-normal shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_16px_40px_rgb(0_0_0/0.5)] max-sm:end-4 sm:start-36 sm:top-[15.25rem]">
          &quot;REDIS_URL&quot; is not a secret in the Relic &quot;development&quot; environment.
        </p>
      </div>
      <div className="flex h-8 items-center gap-5 bg-[var(--brand-violet-700)] px-4 text-xs">
        <span className="flex items-center gap-1.5">
          <LockKeyhole className="size-3" /> development
        </span>
        <span className="ms-auto text-white/70">TypeScript</span>
      </div>
    </Window>
  );
}

export function WebScene() {
  return (
    <Window title="withrelic.com" className="h-full">
      <div className="grid flex-1 text-sm sm:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)_17rem]">
        <ul className="hidden space-y-1 border-e border-white/[0.07] bg-black/20 p-3 sm:block">
          {["development", "staging", "production"].map((name, index) => (
            <li
              key={name}
              className={cn("rounded-lg px-3 py-2", index === 0 ? "bg-white/10" : "text-white/55")}
            >
              {name}
            </li>
          ))}
        </ul>
        <ul className="divide-y divide-white/[0.06]">
          {["DATABASE_URL", "REDIS_URL", "SESSION_SECRET", "STRIPE_SECRET_KEY", "SENTRY_DSN"].map(
            (name, index) => (
              <li
                key={name}
                className={cn(
                  "flex items-center justify-between gap-4 px-5 py-3.5 font-mono text-[13px]",
                  index === 0 && "bg-[rgb(116_83_229/0.18)]",
                )}
              >
                {name}
                <span
                  className={index === 0 ? "text-[var(--brand-ember)] lg:hidden" : "text-white/30"}
                >
                  {index === 0 ? "postgres://…" : "••••••••"}
                </span>
              </li>
            ),
          )}
        </ul>
        <div className="hidden space-y-5 border-s border-white/[0.07] bg-black/20 p-5 lg:block">
          <p className="font-mono text-[13px]">DATABASE_URL</p>
          <p className="rounded-lg bg-black/40 p-3 font-mono text-[13px] leading-6 break-all text-[var(--brand-ember)] shadow-[inset_0_0_0_1px_rgb(255_161_65/0.25)]">
            postgres://app@localhost:5432/shop
          </p>
          <p className="flex justify-between text-white/55">
            Scope <span className="text-white/90">server</span>
          </p>
          <p className="flex justify-between text-white/55">
            Updated <span className="text-white/90">12d</span>
          </p>
        </div>
      </div>
    </Window>
  );
}

export function ChromeScene() {
  const tab = "flex-1 rounded-md py-1.5 text-center";
  return (
    <Window title="dashboard.stripe.com" className="h-full">
      <div className="relative flex-1 p-5 sm:p-10">
        <div aria-hidden="true" className="max-w-xl space-y-4">
          <div className="h-5 w-40 rounded bg-white/12" />
          <div className="h-3 w-72 max-w-full rounded bg-white/[0.06]" />
          <div className="mt-8 h-24 rounded-xl bg-white/[0.05]" />
          <div className="h-24 rounded-xl bg-white/[0.05]" />
        </div>
        <div className="window absolute end-4 top-3 w-[min(21rem,calc(100%-2rem))] space-y-4 bg-[#0e0c19] p-5 text-sm sm:end-10">
          <p className="flex items-center gap-2.5 text-base font-semibold">
            {/* oxlint-disable-next-line nextjs/no-img-element */}
            <img src="/relic-mark-light.svg" alt="" className="size-5" /> Relic
          </p>
          <div className="flex rounded-lg bg-white/[0.07] p-1 text-white/55">
            <span className={cn(tab, "bg-[#07050d] text-white")}>Save</span>
            <span className={tab}>Fill</span>
          </div>
          <div>
            <p className="mb-1.5 text-white/70">Name</p>
            <p className="rounded-lg bg-white/[0.07] px-3 py-2.5">Stripe sandbox</p>
          </div>
          <div>
            <p className="mb-1.5 text-white/70">API key</p>
            <p className="flex items-center justify-between rounded-lg bg-white/[0.07] px-3 py-2.5">
              ••••••••••••••••••
              <Eye className="size-4 text-white/60" />
            </p>
          </div>
          <p className="rounded-lg bg-[var(--brand-violet-600)] py-2.5 text-center font-medium">
            Save to vault
          </p>
        </div>
      </div>
    </Window>
  );
}

export function MenuBarScene() {
  const items = [
    [KeyRound, "Stripe live", "API Key · Updated 1 hr. ago", "Due in 2 wk."],
    [KeyRound, "OpenAI API", "API Key · Updated 1 day ago", ""],
    [UserRound, "GitHub", "Login · Updated 2 days ago", ""],
    [KeyRound, "Vercel deploy token", "API Key · Updated 5 days ago", ""],
  ] as const;
  return (
    <div className="flex h-full items-start justify-center sm:pt-4">
      <div
        lang="en-US"
        dir="ltr"
        className="window w-full max-w-[44rem] bg-[#1a162b]/85 text-start text-sm backdrop-blur-2xl"
      >
        <p className="m-3 flex items-center gap-3 rounded-lg bg-white/[0.08] px-4 py-3 text-base text-white/50">
          <Search className="size-4" /> Search credentials
        </p>
        <ul className="border-y border-white/[0.07] bg-black/20 p-2">
          {items.map(([Icon, name, detail, note], index) => (
            <li
              key={name}
              className={cn(
                "flex items-center gap-3.5 rounded-lg px-3 py-2.5",
                index === 0 && "bg-[rgb(116_83_229/0.28)]",
              )}
            >
              <span className="grid size-9 place-items-center rounded-lg bg-white/[0.08]">
                <Icon className={cn("size-4", violet)} />
              </span>
              <span className="flex-1">
                <span className="block font-medium">{name}</span>
                <span className="block text-xs text-white/55">{detail}</span>
              </span>
              <span className="text-xs text-yellow-200/80">{note}</span>
            </li>
          ))}
        </ul>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-xs text-white/60">
          <span className="me-auto">7 items</span>
          <span>
            <Keycap>↑↓</Keycap> Select
          </span>
          <span>
            <Keycap>↩</Keycap> Copy Ref
          </span>
          <span className="hidden sm:inline">
            <Keycap>⌘L</Keycap> Lock
          </span>
        </p>
      </div>
    </div>
  );
}
