import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ContainerLines } from "@/components/container-lines";
import { Header } from "@/components/header";
import { MinifiedFooter } from "@/components/minified-footer";
import { Trans } from "@/lib/i18n";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <ContainerLines />
      <Header />
      <main className="site-frame site-enter grid flex-1 md:grid-cols-2">
        <div className="site-cell flex flex-col justify-end py-10 md:py-16">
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
          className="row-start-1 grid place-items-center bg-muted/40 py-14 border-b border-border md:border-b-0 md:col-start-2 md:border-s md:border-border"
        >
          <span className="font-mono text-[clamp(7rem,18vw,14rem)] leading-none font-semibold tracking-[-0.09em] text-ink select-none [mask-image:radial-gradient(circle,black_1px,transparent_1.5px)] [mask-size:3.5px_3.5px]">
            404
          </span>
        </div>
      </main>
      <div className="site-frame border-t border-border">
        <MinifiedFooter />
      </div>
    </div>
  );
}
