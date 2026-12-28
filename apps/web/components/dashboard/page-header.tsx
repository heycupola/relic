import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Trans } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

interface PageHeaderProps {
  /** Leave it out while it loads: a bar holds its place. */
  title?: string;
  description?: string;
  actions?: ReactNode;
  back?: { href: string; label: string };
}

/** On wide screens the line under it continues the line under the logo in the rail. */
export function PageHeader({ title, description, actions, back }: PageHeaderProps) {
  return (
    <header className="flex flex-col justify-center bg-background px-5 py-3 sm:px-6 lg:min-h-[calc(4.5rem-1px)] lg:py-2">
      <div className="flex flex-col gap-3 sm:min-h-11 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          {back && (
            <Link
              href={back.href}
              aria-label={back.label}
              title={back.label}
              className={`-ms-3.5 inline-flex size-11 shrink-0 items-center justify-center text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
            </Link>
          )}
          <div className="min-w-0">
            <h1 className="text-xl leading-7 font-medium tracking-[-0.03em] text-balance wrap-anywhere sm:text-2xl sm:leading-7">
              {title ?? (
                <span className="block h-7 w-56 max-w-full bg-muted motion-safe:animate-pulse">
                  <span className="sr-only">
                    <Trans id="common.loading" />
                  </span>
                </span>
              )}
            </h1>
            {description && (
              <p className="max-w-xl text-sm text-pretty text-foreground/65">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
