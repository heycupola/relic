"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, LoaderCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { SealMark } from "@/components/seal-mark";
import { ViewControls } from "@/components/view-controls";
import { useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";

/** Sign-in, onboarding and confirmation screens: the task on one side, the mark on the other. */
export function AccountShell({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useI18n();

  return (
    <div className="grid min-h-dvh bg-background text-foreground lg:grid-cols-2">
      <div className="flex min-w-0 flex-col">
        <header className="site-cell flex h-18 items-center justify-between pt-[env(safe-area-inset-top)]">
          <Link
            href="/"
            aria-label={t("common.home")}
            className={`group inline-flex min-h-11 items-center rounded-lg py-2 ${focusRing}`}
          >
            <Logo />
          </Link>
          <ViewControls themeOnly />
        </header>
        <main className="site-cell site-enter flex flex-1 items-center justify-center py-10 sm:py-14">
          <div className={cn("flex w-full min-w-0 max-w-md flex-col gap-8", className)}>
            {children}
          </div>
        </main>
        <footer className="site-cell pb-[env(safe-area-inset-bottom)]">
          <div className="flex py-3">
            <LanguageSwitcher />
          </div>
        </footer>
      </div>
      <div aria-hidden="true" className="hidden p-3 ps-0 lg:block">
        <div className="stage sticky [--stage:var(--violet-500)] top-3 h-[calc(100dvh-1.5rem)]">
          <div className="group absolute top-1/2 left-1/2 -translate-x-[38%] -translate-y-1/2 rounded-full rtl:-translate-x-[62%]">
            <SealMark tone="violet" className="seal-enter size-[clamp(38rem,62vw,64rem)]" />
          </div>
        </div>
      </div>
    </div>
  );
}

interface AccountHeadingProps {
  id?: string;
  title: string;
  description?: string;
}

export function AccountHeading({ id, title, description }: AccountHeadingProps) {
  return (
    <div className="space-y-4">
      <h1
        id={id}
        className="font-display text-4xl leading-[1.06] tracking-[-0.035em] text-balance wrap-anywhere [font-weight:480] sm:text-5xl"
      >
        {title}
      </h1>
      {description && (
        <p className="text-base leading-relaxed text-pretty text-foreground/65">{description}</p>
      )}
    </div>
  );
}

export function AccountLoading({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2.5 text-sm text-foreground/70">
      <LoaderCircle
        className="size-4 shrink-0 text-ink motion-safe:animate-spin"
        aria-hidden="true"
      />
      {children}
    </p>
  );
}

export function AccountLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={`group inline-flex min-h-12 items-center justify-center gap-3 px-4 text-sm ${primaryButton}`}
    >
      {children}
      <ArrowRight
        className="size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1 rtl:rotate-180 rtl:motion-safe:group-hover:-translate-x-1"
        aria-hidden="true"
      />
    </Link>
  );
}
