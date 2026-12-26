import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { getChangelogEntries } from "@/lib/content";
import { type MessageKey, Trans } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { AppPreview } from "./app-preview";
import { type ArtVariant, HeroCanvas } from "./hero-art/canvas";
import { InstallPanel } from "./installer";
import { LocalizedSection } from "./localized-section";
import { LockArt } from "./lock-art";

/**
 * A claim in the pitch. It leads to the section that shows it. The line under it marks the link
 * for a reader who cannot tell its colour from the text around it.
 */
function Claim({ href, id }: { href: string; id: MessageKey }) {
  return (
    <a
      href={href}
      className={`border-b border-electric-ink/50 bg-electric-ink/10 box-decoration-clone px-1 py-0.5 text-ink transition-colors hover:border-electric-ink hover:bg-electric-ink/20 sm:whitespace-nowrap ${focusRing}`}
    >
      <Trans id={id} />
    </a>
  );
}

export async function Hero({ artwork }: { artwork: ArtVariant | "original" }) {
  const release = (await getChangelogEntries()).find((entry) => !entry.deprecated);

  return (
    <LocalizedSection labelId="home.intro">
      <div className="site-container site-enter overflow-clip pt-10 pb-10 sm:pt-14 sm:pb-12 md:pt-12 lg:py-[clamp(2.75rem,30svh_-_12.5rem,5rem)]">
        <div className="grid items-center gap-3 sm:gap-4 md:grid-cols-[60%_40%] md:gap-0">
          <div className="relative z-10">
            {release && (
              <Link
                href={release.href}
                className={`group mb-5 inline-flex min-h-11 items-center gap-2.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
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
            <h1 className="text-[clamp(1.65rem,8.65vw,3rem)] leading-[1.06] font-[550] tracking-[-0.045em] md:text-[clamp(2.35rem,5.3vw,3.4rem)]">
              <Trans id="home.headline" /> <br />
              <Trans id="home.subhead" />
            </h1>
            <p className="mt-5 max-w-[29rem] text-base leading-relaxed text-pretty text-foreground/65 lg:text-lg lg:leading-[1.65]">
              <Trans
                id="home.description"
                values={{
                  device: <Claim href="#how" id="home.claimDevice" />,
                  env: <Claim href="#follow" id="home.claimEnv" />,
                  names: <Claim href="#agents" id="home.claimNames" />,
                }}
              />
            </p>
          </div>
          <div className="hidden md:col-start-2 md:-my-11 md:-mr-8 md:-ml-5 md:block lg:-mr-12 lg:-ml-6">
            {artwork === "original" ? <LockArt /> : <HeroCanvas variant={artwork} />}
          </div>
        </div>
        {/* Installing is the way in, so it stands where a button would. */}
        <InstallPanel className="relative z-10 mt-8 md:mt-10" />
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <AppPreview />
          <a
            href={`${SITE_DOCS_URL}/introduction#installation`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
          >
            <Trans id="common.installGuide" />
            <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
          </a>
        </div>
      </div>
    </LocalizedSection>
  );
}
