import { ArrowUpRight, Rss } from "lucide-react";
import { ContentCta } from "@/components/content-cta";
import { ContentEmptyState } from "@/components/content-empty-state";
import { ContentHero, ContentRegion } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { ReleaseList } from "@/components/release-list";
import { getChangelogEntries } from "@/lib/content";
import { breadcrumbs, getChangelogMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import {
  CHANGELOG_DESCRIPTION,
  CHANGELOG_FEED_PATH,
  CHANGELOG_PATH,
  CHANGELOG_TITLE,
  getAbsoluteUrl,
  SITE_RELEASES_URL,
} from "@/lib/site";

export const metadata = getChangelogMetadata();

export default async function ChangelogPage() {
  const entries = await getChangelogEntries();
  const releases = entries.map(
    ({ slug, version, formattedDate, isoDate, deprecated, href, description, searchText }) => ({
      slug,
      version,
      formattedDate,
      isoDate,
      deprecated,
      href,
      description,
      searchText,
    }),
  );
  const schema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `Relic ${CHANGELOG_TITLE}`,
    description: CHANGELOG_DESCRIPTION,
    url: getAbsoluteUrl(CHANGELOG_PATH),
    inLanguage: "en-US",
    publisher,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: releases
        .filter((item) => !item.deprecated)
        .map((entry, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: getAbsoluteUrl(entry.href),
          name: `Relic ${entry.version}`,
          description: entry.description,
        })),
    },
  };

  return (
    <ContentPageShell>
      <JsonLd data={[schema, breadcrumbs({ name: CHANGELOG_TITLE, path: CHANGELOG_PATH })]} />
      <ContentHero
        artwork="layers"
        title={<Trans id="common.changelog" />}
        description={<Trans id="editorial.changelogDescription" />}
        ariaLabelId="editorial.changelogResources"
        links={[
          {
            href: CHANGELOG_FEED_PATH,
            label: <Trans id="editorial.rssFeed" />,
            icon: <Rss className="size-4" aria-hidden="true" />,
          },
          {
            href: SITE_RELEASES_URL,
            label: <Trans id="editorial.githubReleases" />,
            external: true,
            icon: <ArrowUpRight className="size-4" aria-hidden="true" />,
          },
        ]}
      />
      <ContentRegion
        as="section"
        ariaLabelId="editorial.releases"
        className="border-b border-border"
      >
        <div className="site-container">
          {releases.length ? (
            <ReleaseList entries={releases} />
          ) : (
            <ContentEmptyState
              title={<Trans id="editorial.noReleases" />}
              description={<Trans id="editorial.noReleasesDescription" />}
              actions={[
                {
                  href: SITE_RELEASES_URL,
                  label: <Trans id="editorial.githubReleases" />,
                  external: true,
                },
              ]}
            />
          )}
        </div>
      </ContentRegion>
      <ContentCta
        titleId="common.install"
        descriptionId="editorial.installDescription"
        place="changelog"
      />
    </ContentPageShell>
  );
}
