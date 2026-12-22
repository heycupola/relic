import { cn } from "@repo/ui/lib/utils";
import { Trans } from "@/lib/i18n";
import { type Tone, tone } from "./primitives";

export interface Stat {
  label: string;
  value: number | string;
  hint: string;
  hintTone?: Tone;
}

/** The figures at the foot of the overview stage. */
export function StatStrip({ stats, isLoading }: { stats: Stat[]; isLoading?: boolean }) {
  return (
    <dl
      aria-busy={isLoading}
      className="grid grid-cols-2 border-t border-white/[0.08] bg-black/25 backdrop-blur-xl md:grid-cols-4"
    >
      {stats.map(({ label, value, hint, hintTone }, index) => (
        <div
          key={label}
          className={cn(
            "flex min-w-0 flex-col gap-1.5 border-white/[0.08] px-5 py-4 sm:px-7 sm:py-5",
            index % 2 === 1 && "border-s",
            index === 2 && "md:border-s",
            index > 1 && "max-md:border-t",
          )}
        >
          <dt className="text-[13px] wrap-anywhere text-foreground/65">{label}</dt>
          {isLoading ? (
            <dd className="space-y-3 py-1 motion-safe:animate-pulse">
              <span className="sr-only">
                <Trans id="common.loading" />
              </span>
              <div className="h-6 w-12 rounded bg-white/10" />
              <div className="h-3 w-20 rounded bg-white/10" />
            </dd>
          ) : (
            <dd className="flex flex-1 flex-col gap-1">
              <div className="flex-1 font-display text-2xl leading-8 tracking-[-0.03em] wrap-anywhere tabular-nums [font-stretch:112%] [font-weight:480] sm:text-[1.75rem]">
                {value}
              </div>
              <div
                title={hint}
                className={cn(
                  "truncate text-xs leading-5",
                  hintTone ? tone[hintTone] : "text-muted-foreground",
                )}
              >
                {hint}
              </div>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}
