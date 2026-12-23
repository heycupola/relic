import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { DownloadApps, DownloadCli, DownloadServers } from "@/components/downloads";
import { Installer } from "@/components/installer";
import { JsonLd } from "@/components/json-ld";
import { SectionGap } from "@/components/section-wrapper";
import { getChangelogEntries } from "@/lib/content";
import { breadcrumbs, pageMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { DOWNLOAD_PATH, getAbsoluteUrl, ogImagePath } from "@/lib/site";
import { DOWNLOAD_DESCRIPTION, DOWNLOAD_TITLE, DOWNLOAD_UPDATED } from "@/lib/site-copy";

const imagePath = ogImagePath("download");
const title = "Download Relic — CLI, Mac app, and extensions";

export const metadata = pageMetadata({
  path: DOWNLOAD_PATH,
  title,
  description: DOWNLOAD_DESCRIPTION,
  imagePath,
});

const page = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: title,
  description: DOWNLOAD_DESCRIPTION,
  url: getAbsoluteUrl(DOWNLOAD_PATH),
  inLanguage: "en-US",
  dateModified: DOWNLOAD_UPDATED,
  image: getAbsoluteUrl(imagePath),
  publisher,
};

export default async function DownloadPage() {
  const releases = await getChangelogEntries();
  const release = releases.find((entry) => !entry.deprecated);

  return (
    <ContentPageShell>
      <JsonLd data={[page, breadcrumbs({ name: DOWNLOAD_TITLE, path: DOWNLOAD_PATH })]} />
      <ContentHero
        title={<Trans id="download.title" />}
        artwork="keycap"
        ariaLabelId="download.nav"
        description={<Trans id="download.description" />}
        action={
          <div className="w-full max-w-xl min-w-0">
            <Installer />
          </div>
        }
      />
      <SectionGap />
      <DownloadCli release={release && { version: release.version, href: release.href }} />
      <SectionGap />
      <DownloadApps />
      <SectionGap />
      <DownloadServers />
    </ContentPageShell>
  );
}
