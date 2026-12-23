import { ContentPageShell } from "@/components/content-page-shell";
import { DownloadMethods, DownloadGrid, DownloadServers } from "@/components/downloads";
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
      <header className="border-b border-border">
        <div className="site-container site-enter py-6 sm:py-7">
          <h1 className="site-title">
            <Trans id="download.title" />
          </h1>
          <p className="mt-2.5 text-base text-pretty text-foreground/65 sm:text-lg">
            <Trans id="download.description" />
          </p>
        </div>
      </header>
      <DownloadGrid />
      <SectionGap />
      <DownloadMethods release={release && { version: release.version, href: release.href }} />
      <SectionGap />
      <DownloadServers />
    </ContentPageShell>
  );
}
