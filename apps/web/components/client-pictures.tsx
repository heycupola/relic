import { cn } from "@repo/ui/lib/utils";
import {
  BatteryFull,
  Eye,
  KeyRound,
  LockKeyhole,
  Puzzle,
  Search,
  UserRound,
  Wifi,
} from "lucide-react";
import type { ReactNode } from "react";

// Small stills of the real clients. They do not move, and each one has a single accent.
// Two of them stand side by side on a phone, so each one also reads at about 9rem.

const muted = "text-foreground/55";
const icon = "size-3 shrink-0";

function Mark() {
  return (
    <svg viewBox="0 0 10 10" fill="currentColor" className="size-2.5 shrink-0">
      <path d="M0 10V0H10V10H4V4H6V8H8V2H2V10Z" />
    </svg>
  );
}

interface PictureProps {
  className?: string;
}

/** A plain, small box for a still. */
function Picture({ children, className }: PictureProps & { children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      lang="en-US"
      dir="ltr"
      className={cn(
        "@container relative h-36 overflow-hidden border border-border bg-muted/50 text-[0.6875rem] leading-none whitespace-nowrap transition-colors group-hover:border-foreground/25",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A window that stands on the lower edge of its picture. */
function Window({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "absolute bottom-0 overflow-hidden border border-b-0 border-foreground/15 bg-background",
        className ?? "inset-x-3 top-3",
      )}
    >
      {children}
    </div>
  );
}

export function TerminalPicture({ className }: PictureProps) {
  return (
    <Picture className={className}>
      <Window className="inset-x-3 top-3 font-mono">
        <p className="flex h-6 items-center border-b border-border px-2.5">
          <span className={cn("whitespace-pre", muted)}>shop / </span>development
          <span className="ms-auto text-green-700 @max-[14rem]:hidden dark:text-green-400">
            ● owned
          </span>
        </p>
        {[
          ["DATABASE_URL", "12d"],
          ["REDIS_URL", "80d"],
          ["SESSION_SECRET", "3d"],
          ["STRIPE_SECRET_KEY", "41d"],
        ].map(([name, age], index) => (
          <p
            key={name}
            className={cn(
              "flex h-[1.625rem] items-center justify-between border-s-2 ps-2 pe-2.5",
              index === 1 ? "border-electric-ink bg-electric-ink/10" : "border-transparent",
            )}
          >
            {name} <span className={muted}>{age}</span>
          </p>
        ))}
      </Window>
    </Picture>
  );
}

export function MenuBarPicture({ className }: PictureProps) {
  const row = "flex h-7 items-center gap-2 border-s-2 px-2";
  return (
    <Picture className={className}>
      <div className="flex h-6 items-center gap-2 border-b border-border bg-background ps-3 pe-2.5">
        <b className="me-auto font-semibold">Finder</b>
        <span className="grid h-full w-6 place-items-center bg-foreground/10">
          <Mark />
        </span>
        <Wifi className={icon} />
        <BatteryFull className="size-3.5 shrink-0" />
        9:41
      </div>
      <Window className="end-2.5 top-7 w-44 max-w-[calc(100%-1.25rem)]">
        <p className={cn("flex h-7 items-center gap-2 border-b border-border px-2.5", muted)}>
          <Search className={icon} /> Search credentials
        </p>
        <p className={cn(row, "border-electric-ink bg-electric-ink/10")}>
          <KeyRound className={cn(icon, "text-ink")} /> Stripe live
        </p>
        <p className={cn(row, "border-transparent")}>
          <KeyRound className={cn(icon, muted)} /> OpenAI API
        </p>
        <p className={cn(row, "border-transparent")}>
          <UserRound className={cn(icon, muted)} /> GitHub
        </p>
      </Window>
    </Picture>
  );
}

export function EditorPicture({ className }: PictureProps) {
  const lines: ReactNode[] = [
    <>
      <span className="text-ink">await</span> connect(
    </>,
    <>
      {" "}
      <span className="@max-[12rem]:hidden"> </span>process.env.
      <span className="underline decoration-amber-500 decoration-wavy underline-offset-[3px]">
        DB_URL
      </span>
    </>,
    ");",
  ];
  return (
    <Picture className={className}>
      {/* In a narrow picture the window runs out at the side, so the underlined name stays whole. */}
      <Window className="start-3 top-3 end-0 @max-[12rem]:border-e-0 @min-[12rem]:end-3">
        <p className="flex h-6 border-b border-border">
          <span className="flex items-center border-e border-border px-2.5">server.ts</span>
        </p>
        <div className="pt-2.5 font-mono leading-5">
          {lines.map((line, index) => (
            <p key={index} className="flex whitespace-pre">
              <span className={cn("w-7 shrink-0 text-center @max-[12rem]:hidden", muted)}>
                {index + 1}
              </span>
              <span className="@max-[12rem]:ps-2">{line}</span>
            </p>
          ))}
        </div>
        <p className="absolute inset-x-0 bottom-0 flex h-5 items-center gap-1.5 bg-electric-ink px-2.5 text-white">
          <LockKeyhole className="size-2.5 shrink-0" /> development
        </p>
      </Window>
    </Picture>
  );
}

export function ChromePicture({ className }: PictureProps) {
  const field = "flex h-6 items-center justify-between border border-border bg-muted/40 px-2";
  return (
    <Picture className={className}>
      <Window>
        <div className="flex h-7 items-center gap-2 border-b border-border ps-2 pe-1">
          <span
            className={cn(
              "flex h-4 min-w-0 flex-1 items-center overflow-hidden bg-muted px-1.5",
              muted,
            )}
          >
            stripe.com
          </span>
          <Puzzle className={cn(icon, muted)} />
          <span className="grid size-5 place-items-center bg-foreground/10">
            <Mark />
          </span>
        </div>
        <div className="absolute end-1 top-8 bottom-0 w-36 max-w-[calc(100%-1rem)] space-y-1.5 border border-b-0 border-foreground/15 bg-background p-1.5">
          <p className={field}>Stripe sandbox</p>
          <p className={field}>
            •••••••••• <Eye className={cn(icon, muted)} />
          </p>
          <p className="grid h-6 place-items-center bg-electric-ink font-medium text-white">
            Save to vault
          </p>
        </div>
      </Window>
    </Picture>
  );
}

export function WebPicture({ className }: PictureProps) {
  return (
    <Picture className={className}>
      <Window>
        <p className="flex h-[1.625rem] items-center gap-2 border-b border-border px-2.5 font-medium">
          <Mark /> shop
        </p>
        <p className="flex h-[1.625rem] border-b border-border">
          {["development", "staging"].map((name, index) => (
            <span
              key={name}
              className={cn(
                "flex items-center gap-1.5 px-2.5",
                index === 0 ? "bg-electric-ink/10 text-ink" : cn(muted, "@max-[12rem]:hidden"),
              )}
            >
              <span
                className={cn("size-1", index === 0 ? "bg-electric-ink" : "bg-foreground/25")}
              />
              {name}
            </span>
          ))}
        </p>
        <ul className="divide-y divide-border font-mono">
          {["DATABASE_URL", "REDIS_URL", "SENTRY_DSN"].map((name) => (
            <li key={name} className="flex h-[1.625rem] items-center gap-2 px-2.5">
              <span className="flex-1">{name}</span>
              <span className="text-foreground/40 @max-[12rem]:hidden">••••••</span>
              <Eye className={cn(icon, muted)} />
            </li>
          ))}
        </ul>
      </Window>
    </Picture>
  );
}
