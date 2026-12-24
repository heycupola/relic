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

export function PageHeader({ title, description, actions, back }: PageHeaderProps) {
  return (
    <header className="bg-background px-5 py-7 sm:px-6 lg:py-9">
      {back && (
        <Link
          href={back.href}
          className={`-mt-3 mb-1 inline-flex min-h-11 items-center gap-2 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-5 sm:min-h-11 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-2.5">
          <h1 className="text-[2rem] leading-[1.1] tracking-[-0.04em] text-balance wrap-anywhere font-[550] sm:text-4xl">
            {title ?? (
              <span className="block h-[1.1em] w-56 max-w-full bg-muted motion-safe:animate-pulse">
                <span className="sr-only">
                  <Trans id="common.loading" />
                </span>
              </span>
            )}
          </h1>
          {description && (
            <p className="max-w-xl text-sm leading-relaxed text-pretty text-foreground/65 sm:text-base">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  );
}
