import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/header";
import { MinifiedFooter } from "@/components/minified-footer";
import { SealMark } from "@/components/seal-mark";
import { Trans } from "@/lib/i18n";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <Header />
      <main className="site-enter site-frame grid flex-1 md:grid-cols-2">
        <div className="site-cell flex flex-col justify-center py-10 md:py-16">
          <h1 className="site-title">
            <Trans id="common.notFound" />
          </h1>
          <p className="mt-4 max-w-md leading-relaxed text-pretty text-foreground/65 sm:text-lg">
            <Trans id="common.notFoundDescription" />
          </p>
          <div className="mt-7 flex flex-wrap gap-3 text-sm">
            <Link
              href="/"
              className={`inline-flex min-h-11 items-center gap-2 px-4 ${primaryButton}`}
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />{" "}
              <Trans id="common.goHome" />
            </Link>
            <Link
              href="/dashboard"
              className={`inline-flex min-h-11 items-center gap-2 px-4 ${secondaryButton}`}
            >
              <Trans id="common.dashboard" />
            </Link>
          </div>
          <Link
            href="/changelog"
            className={`mt-5 inline-flex min-h-11 items-center gap-1 py-2 text-sm text-foreground/65 hover:text-foreground ${focusRing}`}
          >
            <Trans id="common.browseReleases" />{" "}
            <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <div
          aria-hidden="true"
          className="stage [--stage:var(--violet-500)] row-start-1 mx-2 h-64 sm:mx-3 md:col-start-2 md:ms-0 md:h-auto md:min-h-[34rem]"
        >
          <SealMark
            parted
            tone="violet"
            className="absolute top-1/2 left-1/2 size-[28rem] -translate-x-1/2 -translate-y-[38%] md:size-[46rem] md:-translate-x-[38%] md:-translate-y-1/2"
          />
        </div>
      </main>
      <div className="site-frame">
        <MinifiedFooter />
      </div>
    </div>
  );
}
