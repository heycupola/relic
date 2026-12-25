import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ContainerLines } from "@/components/container-lines";
import { Header } from "@/components/header";
import { LocaleLink } from "@/components/locale-link";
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
      <main className="site-container site-enter grid flex-1 items-center gap-6 py-12 sm:py-20 md:grid-cols-[1fr_auto]">
        <div>
          <h1 className="site-title">
            <Trans id="common.notFound" />
          </h1>
          <p className="mt-4 max-w-md leading-relaxed text-pretty text-foreground/65 sm:text-lg">
            <Trans id="common.notFoundDescription" />
          </p>
          <div className="mt-7 flex flex-wrap gap-3 text-sm">
            <LocaleLink
              href="/"
              className={`inline-flex min-h-11 items-center gap-2 px-4 ${primaryButton}`}
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />{" "}
              <Trans id="common.goHome" />
            </LocaleLink>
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
        <div className="row-start-1 font-mono text-[clamp(6rem,15vw,11rem)] leading-none font-semibold tracking-[-0.09em] text-ink select-none [mask-image:radial-gradient(circle,black_1px,transparent_1.5px)] [mask-size:3.5px_3.5px] md:col-start-2 md:pr-5">
          404
        </div>
      </main>
      <MinifiedFooter />
    </div>
  );
}
