import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { getChangelogEntries } from "@/lib/content";
import { SITE_DESCRIPTION, SITE_DOCS_URL } from "@/lib/site";
import { HERO_LINES } from "@/lib/site-copy";
import { focusRing, primaryButton } from "@/lib/styles";
import { AppPreview } from "./app-preview";
import { type ArtVariant, HeroCanvas } from "./hero-art/canvas";
import { LockArt } from "./lock-art";
import { SectionWrapper } from "./section-wrapper";

export async function Hero({ artwork }: { artwork: ArtVariant | "original" }) {
  const release = (await getChangelogEntries()).find((entry) => !entry.deprecated);

  return (
    <SectionWrapper label="Introduction">
      <div className="site-container site-enter grid items-center gap-3 overflow-clip pt-3 pb-12 sm:gap-4 sm:pt-5 sm:pb-16 md:grid-cols-[60%_40%] md:gap-0 md:py-14 lg:py-[clamp(3rem,35svh_-_12.75rem,6rem)]">
        <div className="relative z-10">
          {release && (
            <Link
              href={release.href}
              className={`group mb-5 inline-flex min-h-11 items-center gap-2.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
            >
              <span className="bg-electric-ink/10 px-1.5 py-0.5 font-mono text-xs text-ink">
                {release.version}
              </span>
              Release notes
              <ArrowRight
                className="size-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </Link>
          )}
          <h1 className="text-[clamp(1.65rem,8.65vw,3rem)] leading-[1.06] font-[550] tracking-[-0.045em] md:text-[clamp(2.35rem,5.3vw,3.4rem)]">
            {HERO_LINES[0]} <br />
            {HERO_LINES[1]}
          </h1>
          <p className="mt-5 max-w-[29rem] text-base leading-relaxed text-pretty text-foreground/65 lg:text-lg lg:leading-[1.55]">
            {SITE_DESCRIPTION}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3 text-sm">
            <a
              href={SITE_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`group inline-flex h-11 items-center justify-center gap-3 px-3 min-[350px]:px-4 sm:px-5 ${primaryButton}`}
            >
              Get started
              <ArrowRight
                className="size-4 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </a>
            <AppPreview />
          </div>
        </div>
        <div className="row-start-1 mx-auto w-32 sm:w-40 md:col-start-2 md:-my-7 md:-mr-8 md:-ml-5 md:w-auto lg:-mr-12 lg:-ml-6">
          {artwork === "original" ? <LockArt /> : <HeroCanvas variant={artwork} />}
        </div>
      </div>
    </SectionWrapper>
  );
}
