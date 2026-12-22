import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { getChangelogEntries } from "@/lib/content";
import { Trans } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, primaryButton } from "@/lib/styles";
import { AppPreview } from "./app-preview";
import { HeroCanvas } from "./hero-art/canvas";
import { InstallHeading, InstallSection } from "./install-section";
import { LocalizedSection } from "./localized-section";

export async function Hero() {
  const release = (await getChangelogEntries()).find((entry) => !entry.deprecated);

  return (
    <LocalizedSection labelId="home.intro">
      <div className="site-frame site-enter grid overflow-clip md:min-h-[min(38rem,calc(100svh-15rem))] md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] md:items-center">
        <div className="site-cell relative z-10 pt-12 pb-14 sm:py-16 md:pe-0">
          {release && (
            <Link
              href={release.href}
              className={`group mb-6 inline-flex min-h-11 items-center gap-2.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
            >
              <span className="bg-electric-ink/10 px-1.5 py-0.5 font-mono text-xs text-ink">
                {release.version}
              </span>
              <Trans id="editorial.releaseNotes" />
              <ArrowRight
                className="size-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </Link>
          )}
          <h1 className="text-[clamp(1.9rem,9.2vw,3.5rem)] leading-[1.06] font-[550] tracking-[-0.045em] text-balance md:text-[clamp(2.5rem,5.4vw,4.25rem)]">
            <Trans id="home.headline" /> <br />
            <Trans id="home.subhead" />
          </h1>
          <p className="mt-6 max-w-[31rem] text-base leading-relaxed text-pretty text-foreground/65 lg:text-lg lg:leading-[1.55]">
            <Trans id="home.description" />
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3 text-sm">
            <a
              href={SITE_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`group inline-flex h-12 items-center justify-center gap-3 px-5 sm:px-6 ${primaryButton}`}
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
        <div className="hidden md:-ms-6 md:block lg:-ms-10">
          <HeroCanvas variant="hybrid-refined" />
        </div>
      </div>
      <div id="install" className="scroll-mt-16 border-t border-border">
        <div className="site-frame site-rail">
          <div className="site-cell pt-6 max-lg:pb-1 lg:py-7">
            <InstallHeading />
          </div>
          <div className="site-cell pt-1 pb-7 lg:py-5">
            <InstallSection />
          </div>
        </div>
      </div>
    </LocalizedSection>
  );
}
