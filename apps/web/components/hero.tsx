import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { getChangelogEntries } from "@/lib/content";
import { Trans } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, primaryButton } from "@/lib/styles";
import { AppPreview } from "./app-preview";
import { InstallSection } from "./install-section";
import { LocalizedSection } from "./localized-section";
import { Seal } from "./seal";

export async function Hero() {
  const release = (await getChangelogEntries()).find((entry) => !entry.deprecated);

  return (
    <LocalizedSection labelId="home.intro" className="px-2 sm:px-3">
      <div className="dark stage stage-glow flex min-h-[min(54rem,calc(100svh-5rem))] flex-col">
        <Seal
          priority
          className="pointer-events-none absolute -end-[16%] -top-[7.5rem] -z-10 w-[min(118%,34rem)] md:-end-[7rem] md:top-1/2 md:w-[clamp(34rem,56vw,56rem)] md:-translate-y-[54%] xl:end-[1rem]"
        />
        {/* Keeps the headline readable where it meets the seal. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--brand-violet-950)_34%,transparent_68%)] md:bg-[linear-gradient(to_right,rgb(7_5_13/0.72)_22%,transparent_52%)] md:rtl:bg-[linear-gradient(to_left,rgb(7_5_13/0.72)_22%,transparent_52%)]"
        />
        <div className="site-container flex flex-1 flex-col justify-end pt-[19rem] pb-9 md:justify-center md:pt-14 md:pb-10">
          {release && (
            <Link
              href={release.href}
              className={`site-enter group mb-5 inline-flex min-h-11 items-center gap-2.5 self-start text-sm text-foreground/70 transition-colors hover:text-foreground md:mb-7 ${focusRing}`}
            >
              <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]">
                {release.version}
              </span>
              <Trans id="editorial.releaseNotes" />
              <ArrowRight
                className="size-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </Link>
          )}
          <h1 className="site-enter font-display text-[clamp(2.375rem,10.4vw,3.5rem)] leading-[1.01] tracking-[-0.04em] text-balance [font-stretch:112%] [font-weight:480] md:max-w-[62%] md:text-[clamp(3rem,5.9vw,5.625rem)]">
            <Trans id="home.headline" />{" "}
            <span className="text-foreground/60">
              <Trans id="home.subhead" />
            </span>
          </h1>
          <p className="site-enter mt-6 max-w-[33rem] text-base leading-relaxed text-pretty text-foreground/75 [animation-delay:80ms] lg:text-lg lg:leading-[1.55]">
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
        <div id="install" className="site-container scroll-mt-24 pb-6 md:pb-10">
          <div className="max-w-[40rem]">
            <InstallSection />
          </div>
        </div>
      </div>
    </LocalizedSection>
  );
}
