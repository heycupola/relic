import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { getChangelogEntries } from "@/lib/content";
import { Trans } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, primaryButton } from "@/lib/styles";
import { AppPreview } from "./app-preview";
import { InstallSection } from "./install-section";
import { LocalizedSection } from "./localized-section";
import { SealMark } from "./seal-mark";

export async function Hero() {
  const release = (await getChangelogEntries()).find((entry) => !entry.deprecated);

  return (
    <LocalizedSection labelId="home.intro">
      <div className="relative isolate flex min-h-[min(54rem,calc(100svh-5rem))] flex-col overflow-hidden">
        <div className="group absolute -end-28 -top-20 -z-10 rounded-full lg:-end-[9rem] lg:top-1/2 lg:-translate-y-1/2 xl:-end-[4rem]">
          <SealMark
            tone="page"
            className="seal-enter size-[22rem] lg:size-[clamp(30rem,50vw,46rem)]"
          />
        </div>
        <div className="site-container flex flex-1 flex-col justify-end pt-[17rem] pb-9 lg:justify-center lg:pt-14 lg:pb-10">
          {release && (
            <Link
              href={release.href}
              className={`site-enter group mb-5 inline-flex min-h-11 items-center gap-2.5 self-start text-sm text-foreground/70 transition-colors hover:text-foreground lg:mb-7 ${focusRing}`}
            >
              <span className="rounded-md bg-foreground/8 px-2 py-0.5 font-mono text-xs text-foreground">
                {release.version}
              </span>
              <Trans id="editorial.releaseNotes" />
              <ArrowRight
                className="size-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </Link>
          )}
          <h1 className="site-enter font-display text-[clamp(2.375rem,10.4vw,3.5rem)] leading-[1.01] tracking-[-0.04em] text-balance [font-weight:480] lg:max-w-[54%] lg:text-[clamp(3rem,5.9vw,5.625rem)]">
            <Trans id="home.headline" />{" "}
            <span className="text-foreground/60">
              <Trans id="home.subhead" />
            </span>
          </h1>
          <p className="site-enter mt-6 max-w-[min(33rem,100%)] lg:max-w-[min(33rem,50%)] text-base leading-relaxed text-pretty text-foreground/75 [animation-delay:80ms] lg:text-lg lg:leading-[1.55]">
            <Trans id="home.description" />
          </p>
          <div className="site-enter mt-8 flex flex-wrap items-center gap-3 text-[0.9375rem] [animation-delay:140ms]">
            <a
              href={SITE_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`group inline-flex h-12 items-center justify-center gap-3 px-6 ${primaryButton}`}
            >
              <Trans id="home.start" />
              <ArrowRight
                className="size-4 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </a>
            <AppPreview />
          </div>
        </div>
        <div id="install" className="site-container scroll-mt-24 pb-6 lg:pb-10">
          <div className="max-w-[40rem]">
            <InstallSection />
          </div>
        </div>
      </div>
    </LocalizedSection>
  );
}
