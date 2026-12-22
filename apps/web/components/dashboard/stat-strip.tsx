import { cn } from "@repo/ui/lib/utils";
import { Trans } from "@/lib/i18n";
import { type Tone, tone } from "./primitives";

export interface Stat {
  label: string;
  value: number | string;
  hint: string;
  hintTone?: Tone;
}

/** A row of figures under the page header. */
export function StatStrip({ stats, isLoading }: { stats: Stat[]; isLoading?: boolean }) {
  return (
    <dl aria-busy={isLoading} className="grid grid-cols-2 gap-px md:grid-cols-4">
      {stats.map(({ label, value, hint, hintTone }) => (
        <div
          key={label}
          className="flex min-w-0 flex-col gap-1.5 bg-background px-5 py-4 sm:px-6 sm:py-5"
        >
          <dt className="text-[13px] wrap-anywhere text-foreground/65">{label}</dt>
          {isLoading ? (
            <dd className="space-y-3 py-1 motion-safe:animate-pulse">
              <span className="sr-only">
                <Trans id="common.loading" />
              </span>
              <div className="h-6 w-12 bg-muted" />
              <div className="h-3 w-20 bg-muted" />
            </dd>
          ) : (
            <dd className="flex flex-1 flex-col gap-1">
              <div className="flex-1 text-2xl leading-8 tracking-[-0.03em] wrap-anywhere tabular-nums font-[550] sm:text-[1.75rem]">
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
