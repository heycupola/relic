"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, LoaderCircle } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ContainerLines } from "@/components/container-lines";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ViewControls } from "@/components/view-controls";
import { useI18n } from "@/lib/i18n";
import { focusRing, primaryButton } from "@/lib/styles";

export function AccountShell({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useI18n();

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <ContainerLines />
      <header className="border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="site-container flex h-16 items-center justify-between md:h-[4.5rem]">
          <Link
            href="/"
            aria-label={t("common.home")}
            className={`inline-flex min-h-11 items-center py-2 ${focusRing}`}
          >
            <Image
              src="/relic-logo-wordmark-dark.svg"
              alt="Relic"
              width={70}
              height={28}
              className="h-6 w-auto sm:h-7 dark:invert"
              priority
            />
          </Link>
          <ViewControls themeOnly />
        </div>
      </header>
      <main className="site-container site-enter flex flex-1 items-center justify-center pt-8 pb-12 sm:pt-12 sm:pb-16">
        <div className={cn("flex w-full min-w-0 max-w-md flex-col gap-7", className)}>
          {children}
        </div>
      </main>
      <footer className="border-t border-border pb-[env(safe-area-inset-bottom)]">
        <div className="site-container flex justify-end py-2">
          <LanguageSwitcher />
        </div>
      </footer>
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
        className="text-3xl leading-[1.12] font-[550] tracking-[-0.045em] text-balance wrap-anywhere sm:text-4xl"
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
      className={`group inline-flex min-h-11 items-center justify-center gap-3 px-4 text-sm ${primaryButton}`}
    >
      {children}
      <ArrowRight
        className="size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1 rtl:rotate-180 rtl:motion-safe:group-hover:-translate-x-1"
        aria-hidden="true"
      />
    </Link>
  );
}
