"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, LoaderCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ContainerLines } from "@/components/container-lines";
import { HeroCanvas } from "@/components/hero-art/canvas";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { ViewControls } from "@/components/view-controls";
import { useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";

/** Sign-in, onboarding and confirmation screens: the task on one side, the lock on the other. */
export function AccountShell({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useI18n();

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <ContainerLines />
      <div className="site-frame grid flex-1 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col lg:border-e lg:border-border">
          <header className="site-cell flex h-16 items-center justify-between pt-[env(safe-area-inset-top)]">
            <Link
              href="/"
              aria-label={t("common.home")}
              className={`inline-flex min-h-11 items-center py-2 ${focusRing}`}
            >
              <Logo />
            </Link>
            <ViewControls themeOnly />
          </header>
          <main className="site-cell site-enter flex flex-1 items-center justify-center py-10 sm:py-14">
            <div className={cn("flex w-full min-w-0 max-w-md flex-col gap-7", className)}>
              {children}
            </div>
          </main>
          <footer className="site-cell pb-[env(safe-area-inset-bottom)]">
            <div className="flex py-2">
              <LanguageSwitcher />
            </div>
          </footer>
        </div>
        <div className="relative hidden bg-muted/40 lg:block">
          <div className="sticky top-0 grid h-dvh place-items-center p-10">
            <div className="w-full max-w-lg">
              <HeroCanvas variant="hybrid-refined" />
            </div>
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
    <div className="space-y-3">
      <h1
        id={id}
        className="text-4xl leading-[1.1] font-[550] tracking-[-0.045em] text-balance wrap-anywhere sm:text-5xl"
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
