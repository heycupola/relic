import { ContentPageShell } from "@/components/content-page-shell";
import { DownloadMethods, DownloadGrid, DownloadServers } from "@/components/downloads";
import { JsonLd } from "@/components/json-ld";
import { SectionGap } from "@/components/section-wrapper";
import { getChangelogEntries } from "@/lib/content";
import { pageMetadata, pageSchema } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { localizedPage } from "@/lib/localized-page";
import { DOWNLOAD_PATH, ogImagePath } from "@/lib/site";
import { DOWNLOAD_DESCRIPTION, DOWNLOAD_TITLE, DOWNLOAD_UPDATED } from "@/lib/site-copy";

const imagePath = ogImagePath("download");

function getPage() {
  return localizedPage(
    {
      path: DOWNLOAD_PATH,
      title: "Download Relic — CLI, Mac app, and extensions",
      description: DOWNLOAD_DESCRIPTION,
      name: DOWNLOAD_TITLE,
    },
    { name: "download.title", description: "download.description" },
  );
}

export async function generateMetadata() {
  return pageMetadata({ ...(await getPage()), imagePath });
}

export default async function DownloadPage() {
  const [page, releases] = await Promise.all([getPage(), getChangelogEntries()]);
  const release = releases.find((entry) => !entry.deprecated);

  return (
    <ContentPageShell>
      <JsonLd data={pageSchema({ ...page, imagePath, updated: DOWNLOAD_UPDATED })} />
      <header className="border-b border-border">
        <div className="site-container site-enter py-6">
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
