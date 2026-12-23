import { headers } from "next/headers";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { DownloadApps, DownloadButton, DownloadCli, DownloadServers } from "@/components/downloads";
import { JsonLd } from "@/components/json-ld";
import { SectionGap } from "@/components/section-wrapper";
import { getChangelogEntries } from "@/lib/content";
import { breadcrumbs, pageMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { isMac } from "@/lib/install-method";
import { DOWNLOAD_PATH, getAbsoluteUrl, MAC_DOWNLOAD_PATH, ogImagePath } from "@/lib/site";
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
  const [requestHeaders, releases] = await Promise.all([headers(), getChangelogEntries()]);
  const onMac = isMac(requestHeaders.get("user-agent") ?? "");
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
          onMac ? (
            <DownloadButton href={MAC_DOWNLOAD_PATH} label="download.mac" />
          ) : (
            <DownloadButton href="#cli" label="home.clientCliAction" />
          )
        }
        links={[
          onMac
            ? { href: "#cli", label: <Trans id="home.clientCliAction" /> }
            : { href: "#apps", label: <Trans id="download.apps" /> },
        ]}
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
